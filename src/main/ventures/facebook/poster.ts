import { AgentError } from '../../agent/core'
import { toEastern } from '@shared/time'
import type { ListingDetail } from '@shared/ventures'
import type { FbIntent, FbPageChoice, FbPlatform, FbPostKind, FbPostRow, FbSettings, FbShopPostInput } from '@shared/venturesFacebook'
import { dueCountdowns } from './calendar'
import { AI_LINE, buildCaption, checkEligible, scanProfanity, shareUrl, type ListingFacts } from './rules'
import type { FacebookStore, FbRow } from './store'

export interface FbPublisher {
  /** Posts one photo with its caption to the Page of this brand. `image` is a web address or a local file path. */
  publishPhoto(a: { brandId: number; image: string | null; /** Several pictures make a carousel. */ images?: string[]; caption: string }): Promise<{ postId: string; url: string }>
  /** A Reel made from pictures, on the Facebook Page of this brand. */
  publishReel?(a: { brandId: number; images: string[]; caption: string }): Promise<{ postId: string; url: string }>
  /** A photo or carousel on the Instagram account of this brand. Web pictures only. */
  publishInstagram?(a: { brandId: number; images: string[]; caption: string }): Promise<{ postId: string; url: string }>
  /** A Reel made from pictures, on the Instagram account of this brand. Any pictures. */
  publishInstagramReel?(a: { brandId: number; images: string[]; caption: string }): Promise<{ postId: string; url: string }>
}
const isWeb = (u: string) => /^https:\/\//i.test(u)
const permanent = (msg: string) => Object.assign(new Error(msg), { kind: 'permanent' })

export interface FbPosterDeps {
  store: FacebookStore
  listing: (id: string) => ListingDetail | null
  /** Every brand that has a Facebook Page connected. Any of them can be a target. */
  pages: () => FbPageChoice[]
  /** The live listings, used to pick pictures for seasonal countdowns. */
  activeListings?: () => ListingDetail[]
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
      const s = this.settings()
      const intent = this.d.store.getIntent(listingId)
      if (intent?.postToFacebook) await this.enqueue(listingId, { brandIds: intent.brandIds, actor: 'system' })
      else if (s.autoSuggest && intent?.mature === false && s.defaultBrandIds.length) await this.enqueue(listingId, { actor: 'system', forceReview: true })
    } catch (e) {
      this.d.audit.write({ actor: 'system', action: 'ventures.facebook.fail', target: `etsy listing ${listingId}`, after: { reason: e instanceof Error ? e.message : 'unknown' } })
    }
  }

  /**
   * Makes one row per Page (and per Instagram account when asked) for a listing. `manual` means a person ticked the Pages, which
   * counts as their word that the listing is family safe. Everything else about the safety gates still applies.
   */
  async enqueue(listingId: string, o: { brandIds?: number[]; manual?: boolean; carousel?: boolean; reel?: boolean; instagram?: boolean; forceReview?: boolean; actor?: string } = {}): Promise<FbPostRow[]> {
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
    const wantIg = o.instagram ?? intent?.instagram ?? false
    const wantReel = o.reel ?? intent?.reel ?? false
    for (const brandId of ids) {
      const page = pages.find((p) => p.brandId === brandId)
      if (!page) {
        this.d.audit.write({ actor, action: 'ventures.facebook.block', target: `etsy listing ${listingId}`, after: { brandId, reason: 'That brand has no Facebook Page connected.' } })
        continue
      }
      const link = shareUrl(s.shopSubdomain, listingId)
      const caption = buildCaption(facts, link, { caption: intent?.caption, hashtags: intent?.hashtags })
      const verdict = checkEligible(facts, caption, { trustFamilySafe: !!o.manual })
      const wanted = intent?.images?.length ? intent.images : listing.images
      const fbImages = wantReel ? wanted.slice(0, 4) : intent?.images && intent.images.length > 1 ? wanted.slice(0, 4) : o.carousel && wanted.length > 1 ? wanted.slice(0, 4) : wanted.slice(0, 1)
      const webPics = (wanted.filter(isWeb).length ? wanted.filter(isWeb) : listing.images.filter(isWeb)).slice(0, 4)
      const igImages = fbImages.length > 1 || (o.carousel && webPics.length > 1) ? webPics : webPics.slice(0, 1)
      const platforms: FbPlatform[] = wantIg && page.hasInstagram ? ['facebook', 'instagram'] : ['facebook']
      for (const platform of platforms) {
        if (this.d.store.recentFor(listingId, brandId, platform, since).length) continue
        const images = platform === 'instagram' && !wantReel ? igImages : fbImages
        const kind: FbPostKind = wantReel ? 'reel' : images.length > 1 ? 'carousel' : 'photo_link'
        const warnings = verdict.ok ? [...verdict.warnings] : []
        let reason = verdict.ok ? null : verdict.reason
        if (!reason && kind === 'reel' && !images.length) reason = 'A Reel needs at least one picture, and this listing has none yet.'
        if (!reason && platform === 'instagram' && kind !== 'reel' && !images.length) warnings.push('Instagram needs the Etsy picture. It will be sent after the next Etsy sync.')
        const status = reason ? 'blocked' : s.reviewFirst || warnings.length || o.forceReview ? 'needs_review' : 'queued'
        out.push(
          this.d.store.insert(
            {
              listing_id: listingId,
              brand_id: brandId,
              page_id: null,
              platform,
              status,
              post_kind: kind,
              images_json: JSON.stringify(images),
              title: null,
              refs_json: '[]',
              block_reason: reason,
              warnings_json: JSON.stringify(warnings),
              share_url: link,
              caption,
              image: images[0] ?? null,
              priority: intent?.priority ?? 50,
              dry_run: s.dryRun || page.mode !== 'live' ? 1 : 0,
            },
            this.iso(),
          ),
        )
        this.d.audit.write({
          actor,
          action: reason ? 'ventures.facebook.block' : 'ventures.facebook.enqueue',
          target: `etsy listing ${listingId}`,
          after: { brandId, platform, status, reason: reason ?? undefined },
        })
      }
    }
    return out.map((i) => this.row(this.d.store.get(i)!))
  }

  /** Held or mature listings, or bad words, in a post that mentions several listings. */
  private shopCheck(caption: string, listingIds: string[]): string | null {
    const hit = scanProfanity(caption, ...listingIds.map((id) => this.d.listing(id)?.title))
    if (hit) return `Contains a word that is not allowed on Facebook posts ("${hit}").`
    for (const id of listingIds) {
      const intent = this.d.store.getIntent(id)
      const l = this.d.listing(id)
      if (intent?.mature === true) return `"${l?.title ?? id}" is marked mature, so it cannot be in a shop post.`
      const v = l ? checkEligible({ id, title: l.title, description: l.description, tags: l.tags, priceCents: l.priceCents, product: intent?.product, mature: false }, undefined) : null
      if (v && !v.ok) return `"${l?.title ?? id}": ${v.reason}`
    }
    return null
  }

  /**
   * A post about the shop, not one listing: a weekly roundup, a sale, a seasonal countdown or a tip. It goes through the same review,
   * safety words, switch, hours and daily limit as a listing post.
   */
  async enqueueShop(input: FbShopPostInput, actor = 'josh'): Promise<FbPostRow[]> {
    const s = this.settings()
    const ids = [...new Set(input.listingIds ?? [])]
    if (!input.brandIds.length) throw new AgentError(400, 'validation', 'Choose at least one Facebook Page.')
    if (input.kind === 'roundup' && (ids.length < 2 || ids.length > 5)) throw new AgentError(400, 'validation', 'A roundup needs 2 to 5 listings.')
    for (const id of ids) if (!this.d.listing(id)) throw new AgentError(404, 'not_found', `ELO has not seen listing ${id} yet.`)
    const link = `https://${s.shopSubdomain.trim().toLowerCase()}.etsy.com`
    const includeLink = input.includeLink ?? (input.kind === 'roundup' || input.kind === 'sale')
    let words = input.caption?.trim() ?? ''
    if (!words && input.kind === 'roundup')
      words = ['New and popular this week:', ...ids.map((id) => `• ${this.d.listing(id)!.title}`)].join('\n')
    if (!words) throw new AgentError(400, 'validation', 'Write the words for this post.')
    const parts = [words]
    if (includeLink && !words.includes(link)) parts.push(link)
    if ((input.kind === 'roundup' || input.kind === 'sale') && !words.includes(AI_LINE)) parts.push(AI_LINE)
    const caption = parts.join('\n\n')
    const images = input.image ? [input.image] : ids.map((id) => this.d.listing(id)!.images[0]).filter(Boolean).slice(0, 4)
    const reason = this.shopCheck(caption, ids)
    const pages = this.d.pages()
    const out: number[] = []
    const stamp = this.iso()
    for (const brandId of [...new Set(input.brandIds)]) {
      const page = pages.find((p) => p.brandId === brandId)
      if (!page) continue
      const platforms: FbPlatform[] = input.instagram && page.hasInstagram ? ['facebook', 'instagram'] : ['facebook']
      for (const platform of platforms) {
        const pics = platform === 'instagram' ? images.filter(isWeb) : images
        const status = reason ? 'blocked' : 'needs_review'
        const id = this.d.store.insert(
          {
            listing_id: `shop-${input.kind}-${this.now()}-${brandId}-${platform}`,
            brand_id: brandId,
            page_id: null,
            platform,
            status,
            post_kind: input.kind,
            images_json: JSON.stringify(pics),
            title: input.title?.trim() || { roundup: 'Weekly roundup', sale: 'Sale announcement', countdown: 'Seasonal countdown', tip: 'Tip' }[input.kind],
            refs_json: JSON.stringify(ids),
            block_reason: reason,
            warnings_json: JSON.stringify(platform === 'instagram' && !pics.length ? ['Instagram needs a web picture, and this post has none.'] : []),
            share_url: includeLink ? link : '',
            caption,
            image: pics[0] ?? null,
            priority: input.kind === 'sale' ? 80 : input.kind === 'roundup' ? 60 : 40,
            dry_run: s.dryRun || page.mode !== 'live' ? 1 : 0,
          },
          stamp,
        )
        out.push(id)
        this.d.audit.write({ actor, action: reason ? 'ventures.facebook.block' : 'ventures.facebook.enqueue', target: `facebook ${input.kind} post`, after: { brandId, platform, status, reason: reason ?? undefined } })
      }
    }
    return out.map((i) => this.row(this.d.store.get(i)!))
  }

  private row(r: FbRow): FbPostRow {
    const l = this.d.listing(r.listing_id)
    const page = this.d.pages().find((p) => p.brandId === r.brand_id)
    return {
      id: r.id,
      listingId: r.listing_id,
      listingTitle: r.title ?? l?.title ?? `Listing ${r.listing_id}`,
      brandId: r.brand_id,
      brandName: page?.brandName ?? `Brand ${r.brand_id}`,
      pageName: page?.pageName ?? null,
      platform: r.platform,
      status: r.status,
      postKind: r.post_kind as FbPostKind,
      images: JSON.parse(r.images_json) as string[],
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
    await this.countdowns().catch(() => {})
    const nowMs = this.now()
    const hour = toEastern(this.iso(nowMs)).hour
    if (hour < s.windowStartHour || hour >= s.windowEndHour) return 0
    let sent = 0
    const claimed = new Set<number>()
    for (const r of this.d.store.due(this.iso(nowMs))) {
      const lane = r.brand_id * 10 + (r.platform === 'instagram' ? 1 : 0)
      if (claimed.has(lane)) continue
      const recent = this.d.store.sentSince(r.brand_id, r.platform, this.iso(nowMs - DAY))
      if (recent.length >= s.maxPostsPerDay) continue
      const last = recent[0]?.posted_at
      if (last && nowMs - Date.parse(last) < s.minHoursBetween * 3_600_000) continue
      if (s.linkBudgetMode === 'on' && r.share_url) {
        const monthStart = toEastern(this.iso(nowMs)).startOf('month').toUTC().toISO()!
        if (this.d.store.linkPostsSince(r.brand_id, r.platform, monthStart) >= s.monthlyLinkBudget) continue
      }
      claimed.add(lane)
      if (await this.publish(r)) sent++
    }
    return sent
  }

  /** Once a day: writes a countdown post (into the review list) for any holiday that is a chosen number of days away. */
  private async countdowns(): Promise<void> {
    const s = this.settings()
    if (!s.autoCountdowns || !s.defaultBrandIds.length) return
    const nowMs = this.now()
    const day = toEastern(this.iso(nowMs)).toISODate()!
    if (this.d.store.getMark(`cd-day:${day}`)) return
    this.d.store.setMark(`cd-day:${day}`)
    for (const due of dueCountdowns(nowMs, s.countdownLeadDays)) {
      if (this.d.store.getMark(due.key)) continue
      this.d.store.setMark(due.key)
      const picks = (this.d.activeListings?.() ?? []).filter((l) => l.state === 'active' && due.event.keywords.some((k) => l.title.toLowerCase().includes(k))).slice(0, 4)
      const words = `${due.daysLeft} ${due.daysLeft === 1 ? 'day' : 'days'} until ${due.event.name}. ${due.event.line}`
      try {
        await this.enqueueShop({ kind: 'countdown', brandIds: s.defaultBrandIds, caption: words, listingIds: picks.map((l) => l.id), includeLink: true, title: `${due.event.name} countdown` }, 'system')
      } catch (e) {
        this.d.audit.write({ actor: 'system', action: 'ventures.facebook.fail', target: `facebook countdown ${due.key}`, after: { reason: e instanceof Error ? e.message : 'unknown' } })
      }
    }
  }

  private async publish(r: FbRow): Promise<boolean> {
    const target = `etsy listing ${r.listing_id}`
    const stamp = this.iso()
    const isShop = r.listing_id.startsWith('shop-')
    const intent = this.d.store.getIntent(r.listing_id)
    const facts = this.facts(r.listing_id, intent)
    const shopReason = isShop ? this.shopCheck(r.caption, JSON.parse(r.refs_json) as string[]) : null
    const verdict = isShop
      ? shopReason
        ? { ok: false as const, reason: shopReason }
        : { ok: true as const, warnings: [] as string[] }
      : facts
        ? checkEligible(facts, r.caption, { trustFamilySafe: true })
        : { ok: false as const, reason: 'The listing is gone.' }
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
      const images = JSON.parse(r.images_json) as string[]
      let res: { postId: string; url: string }
      if (r.platform === 'instagram' && r.post_kind === 'reel') {
        if (!this.d.publisher.publishInstagramReel) throw permanent('Instagram Reels from pictures are not available.')
        res = await this.d.publisher.publishInstagramReel({ brandId: r.brand_id, images, caption: r.caption })
      } else if (r.platform === 'instagram') {
        if (!this.d.publisher.publishInstagram) throw permanent('Instagram posting is not available.')
        const web = images.filter(isWeb).length ? images.filter(isWeb) : (this.d.listing(r.listing_id)?.images ?? []).filter(isWeb).slice(0, images.length > 1 ? 4 : 1)
        res = await this.d.publisher.publishInstagram({ brandId: r.brand_id, images: web, caption: r.caption })
      } else if (r.post_kind === 'reel') {
        if (!this.d.publisher.publishReel) throw permanent('Reels from pictures are not available.')
        res = await this.d.publisher.publishReel({ brandId: r.brand_id, images, caption: r.caption })
      } else {
        res = await this.d.publisher.publishPhoto({ brandId: r.brand_id, image: r.image, images, caption: r.caption })
      }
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
