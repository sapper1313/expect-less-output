import { AgentError } from '../../agent/core'
import { toEastern } from '@shared/time'
import type { ListingDetail } from '@shared/ventures'
import type { FbIntent, FbPageChoice, FbPostRow, FbSettings } from '@shared/venturesFacebook'
import { buildCaption, checkEligible, scanProfanity, shareUrl, type ListingFacts } from './rules'
import type { FacebookStore, FbRow } from './store'

export interface FbPublisher {
  /** Posts one photo with its caption to the Page of this brand. `image` is a web address or a local file path. */
  publishPhoto(a: { brandId: number; image: string | null; caption: string }): Promise<{ postId: string; url: string }>
}

export interface FbPosterDeps {
  store: FacebookStore
  listing: (id: string) => ListingDetail | null
  /** Every brand that has a Facebook Page connected. Any of them can be a target. */
  pages: () => FbPageChoice[]
  publisher: FbPublisher
  audit: { write(e: { actor: string; action: string; target?: string; after?: unknown }): void }
  alert: (headline: string, detail: string) => void
  now?: () => number
}

const RETRY_MIN = [5, 15, 60]
const MAX_ATTEMPTS = 3
const DAY = 86_400_000

/**
 * Shares Etsy listings as photo posts on Facebook Pages. It is a side effect of an Etsy activation and never a condition of it:
 * every public method that runs after an activation swallows its own errors.
 */
export class FacebookPoster {
  constructor(private d: FbPosterDeps) {}
  private now = () => (this.d.now ? this.d.now() : Date.now())
  private iso = (ms = this.now()) => new Date(ms).toISOString()

  settings(): FbSettings {
    return this.d.store.getSettings()
  }
  setSettings(patch: Partial<FbSettings>, actor = 'josh'): FbSettings {
    const before = this.d.store.getSettings()
    const next = this.d.store.setSettings(patch)
    this.d.audit.write({ actor, action: 'ventures.facebook.setting', target: 'facebook settings', after: { before, after: next } })
    return next
  }
  saveIntent(listingId: string, intent: FbIntent): void {
    this.d.store.saveIntent(listingId, intent)
  }
  getIntent(listingId: string): FbIntent | null {
    return this.d.store.getIntent(listingId)
  }
  pages(): FbPageChoice[] {
    return this.d.pages()
  }

  private facts(id: string, intent: FbIntent | null): ListingFacts | null {
    const l = this.d.listing(id)
    if (!l) return null
    return {
      id,
      title: l.title,
      description: l.description,
      tags: l.tags,
      priceCents: l.priceCents,
      product: intent?.product,
      mature: intent?.mature,
      aiDisclosure: intent?.aiDisclosure,
    }
  }

  /** Called after a successful Etsy activation. Never throws. */
  async onActivated(listingId: string): Promise<void> {
    try {
      const intent = this.d.store.getIntent(listingId)
      if (!intent?.postToFacebook) return
      await this.enqueue(listingId, { brandIds: intent.brandIds, actor: 'system' })
    } catch (e) {
      this.d.audit.write({ actor: 'system', action: 'ventures.facebook.fail', target: `etsy listing ${listingId}`, after: { reason: e instanceof Error ? e.message : 'unknown' } })
    }
  }

  /**
   * Makes one row per Page for a listing. `manual` means a person ticked the Pages, which counts as their word that the listing
   * is family safe. Everything else about the safety gates still applies.
   */
  async enqueue(listingId: string, o: { brandIds?: number[]; manual?: boolean; actor?: string } = {}): Promise<FbPostRow[]> {
    const actor = o.actor ?? 'josh'
    const s = this.settings()
    const intent = this.d.store.getIntent(listingId)
    const ids = o.brandIds?.length ? o.brandIds : s.defaultBrandIds
    const pages = this.d.pages()
    const out: number[] = []
    if (!ids.length) {
      this.d.audit.write({ actor, action: 'ventures.facebook.block', target: `etsy listing ${listingId}`, after: { reason: 'No Facebook Page was chosen.' } })
      return []
    }
    const facts = this.facts(listingId, intent)
    if (!facts) throw new AgentError(404, 'not_found', 'ELO has not seen that listing yet.')
    const listing = this.d.listing(listingId)!
    const since = this.iso(this.now() - s.dedupeDays * DAY)
    for (const brandId of ids) {
      const page = pages.find((p) => p.brandId === brandId)
      if (!page) {
        this.d.audit.write({ actor, action: 'ventures.facebook.block', target: `etsy listing ${listingId}`, after: { brandId, reason: 'That brand has no Facebook Page connected.' } })
        continue
      }
      if (this.d.store.recentFor(listingId, brandId, since).length) continue
      const link = shareUrl(s.shopSubdomain, listingId)
      const caption = buildCaption(facts, link, { caption: intent?.caption, hashtags: intent?.hashtags })
      const verdict = checkEligible(facts, caption, { trustFamilySafe: !!o.manual })
      const image = intent?.images?.[0] ?? listing.images[0] ?? null
      const status = !verdict.ok ? 'blocked' : s.reviewFirst || verdict.warnings.length ? 'needs_review' : 'queued'
      const id = this.d.store.insert(
        {
          listing_id: listingId,
          brand_id: brandId,
          page_id: null,
          status,
          post_kind: 'photo_link',
          block_reason: verdict.ok ? null : verdict.reason,
          warnings_json: JSON.stringify(verdict.ok ? verdict.warnings : []),
          share_url: link,
          caption,
          image,
          priority: intent?.priority ?? 50,
          dry_run: s.dryRun || page.mode !== 'live' ? 1 : 0,
        },
        this.iso(),
      )
      out.push(id)
      this.d.audit.write({
        actor,
        action: verdict.ok ? 'ventures.facebook.enqueue' : 'ventures.facebook.block',
        target: `etsy listing ${listingId}`,
        after: { brandId, status, reason: verdict.ok ? undefined : verdict.reason },
      })
    }
    return out.map((i) => this.row(this.d.store.get(i)!))
  }

  private row(r: FbRow): FbPostRow {
    const l = this.d.listing(r.listing_id)
    const page = this.d.pages().find((p) => p.brandId === r.brand_id)
    return {
      id: r.id,
      listingId: r.listing_id,
      listingTitle: l?.title ?? `Listing ${r.listing_id}`,
      brandId: r.brand_id,
      brandName: page?.brandName ?? `Brand ${r.brand_id}`,
      pageName: page?.pageName ?? null,
      status: r.status,
      postKind: r.post_kind,
      blockReason: r.block_reason,
      warnings: JSON.parse(r.warnings_json),
      shareUrl: r.share_url,
      caption: r.caption,
      image: r.image,
      priority: r.priority,
      dryRun: !!r.dry_run,
      attempts: r.attempts,
      lastError: r.last_error,
      fbPostUrl: r.fb_post_url,
      postedAt: r.posted_at,
      createdAt: r.created_at,
    }
  }

  list(): FbPostRow[] {
    return this.d.store.list().map((r) => this.row(r))
  }
  forListing(listingId: string): FbPostRow[] {
    return this.d.store.forListing(listingId).map((r) => this.row(r))
  }

  private mustGet(id: number): FbRow {
    const r = this.d.store.get(id)
    if (!r) throw new AgentError(404, 'not_found', 'No such Facebook post.')
    return r
  }

  /** Josh approves a row, optionally with a changed caption. A blocked row cannot be approved. */
  approve(id: number, caption?: string, actor = 'josh'): FbPostRow {
    const r = this.mustGet(id)
    if (r.status !== 'needs_review') throw new AgentError(409, 'conflict', 'Only posts waiting for review can be approved.')
    const text = caption?.trim() || r.caption
    const hit = scanProfanity(text)
    if (hit) throw new AgentError(400, 'validation', `That caption has a word that is not allowed ("${hit}").`)
    this.d.store.update(id, { caption: text, status: 'queued' }, this.iso())
    this.d.audit.write({ actor, action: 'ventures.facebook.approve', target: `etsy listing ${r.listing_id}`, after: { brandId: r.brand_id } })
    return this.row(this.mustGet(id))
  }

  skip(id: number, actor = 'josh'): FbPostRow {
    const r = this.mustGet(id)
    if (r.status === 'posted') throw new AgentError(409, 'conflict', 'That post is already on Facebook. Remove it on Facebook itself.')
    this.d.store.update(id, { status: 'skipped' }, this.iso())
    this.d.audit.write({ actor, action: 'ventures.facebook.skip', target: `etsy listing ${r.listing_id}`, after: { brandId: r.brand_id } })
    return this.row(this.mustGet(id))
  }

  /** Puts a failed or skipped post back in the review list. */
  retry(id: number, actor = 'josh'): FbPostRow {
    const r = this.mustGet(id)
    if (r.status !== 'failed' && r.status !== 'skipped') throw new AgentError(409, 'conflict', 'Only failed or skipped posts can be tried again.')
    this.d.store.update(id, { status: 'needs_review', attempts: 0, next_try_at: null, last_error: null }, this.iso())
    this.d.audit.write({ actor, action: 'ventures.facebook.enqueue', target: `etsy listing ${r.listing_id}`, after: { brandId: r.brand_id, retry: true } })
    return this.row(this.mustGet(id))
  }

  /** Publishes what is due, within the rules. Safe to call every minute. */
  async tick(): Promise<number> {
    const s = this.settings()
    if (!s.enabled) return 0
    const nowMs = this.now()
    const hour = toEastern(this.iso(nowMs)).hour
    if (hour < s.windowStartHour || hour >= s.windowEndHour) return 0
    let sent = 0
    const claimed = new Set<number>()
    for (const r of this.d.store.due(this.iso(nowMs))) {
      if (claimed.has(r.brand_id)) continue
      const recent = this.d.store.sentSince(r.brand_id, this.iso(nowMs - DAY))
      if (recent.length >= s.maxPostsPerDay) continue
      const last = recent[0]?.posted_at
      if (last && nowMs - Date.parse(last) < s.minHoursBetween * 3_600_000) continue
      claimed.add(r.brand_id)
      if (await this.publish(r)) sent++
    }
    return sent
  }

  private async publish(r: FbRow): Promise<boolean> {
    const target = `etsy listing ${r.listing_id}`
    const stamp = this.iso()
    const intent = this.d.store.getIntent(r.listing_id)
    const facts = this.facts(r.listing_id, intent)
    const verdict = facts ? checkEligible(facts, r.caption, { trustFamilySafe: true }) : { ok: false as const, reason: 'The listing is gone.' }
    if (!verdict.ok) {
      this.d.store.update(r.id, { status: 'blocked', block_reason: verdict.reason }, stamp)
      this.d.audit.write({ actor: 'system', action: 'ventures.facebook.block', target, after: { brandId: r.brand_id, reason: verdict.reason } })
      return false
    }
    // Practice or real is decided now, from the current switch and the Page, not from when the post was queued.
    const page = this.d.pages().find((p) => p.brandId === r.brand_id)
    if (this.settings().dryRun || !page || page.mode !== 'live') {
      this.d.store.update(r.id, { status: 'dry_run', posted_at: stamp }, stamp)
      this.d.audit.write({ actor: 'system', action: 'ventures.facebook.post', target, after: { brandId: r.brand_id, dryRun: true } })
      return true
    }
    try {
      const res = await this.d.publisher.publishPhoto({ brandId: r.brand_id, image: r.image, caption: r.caption })
      this.d.store.update(r.id, { status: 'posted', posted_at: stamp, fb_post_id: res.postId, fb_post_url: res.url, last_error: null }, stamp)
      this.d.audit.write({ actor: 'system', action: 'ventures.facebook.post', target, after: { brandId: r.brand_id, postId: res.postId } })
      return true
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Facebook did not accept the post.'
      const needsReauth = (e as { needsReauth?: boolean }).needsReauth === true
      const transient = (e as { kind?: string }).kind === 'transient'
      const attempts = r.attempts + 1
      const giveUp = needsReauth || !transient || attempts >= MAX_ATTEMPTS
      this.d.store.update(
        r.id,
        giveUp
          ? { status: 'failed', attempts, last_error: msg }
          : { attempts, last_error: msg, next_try_at: this.iso(this.now() + RETRY_MIN[attempts - 1] * 60_000) },
        stamp,
      )
      this.d.audit.write({ actor: 'system', action: 'ventures.facebook.fail', target, after: { brandId: r.brand_id, attempts, reason: msg } })
      if (giveUp) this.d.alert(needsReauth ? 'Facebook login needs reconnecting' : 'A Facebook post failed', needsReauth ? 'Reconnect Meta in Setup Channels, then retry the post in ELS Ventures.' : msg)
      return false
    }
  }
}
