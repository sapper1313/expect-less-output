import type { Db } from '../../db'
import { FB_DEFAULTS, type FbIntent, type FbPlatform, type FbPostStatus, type FbSettings } from '@shared/venturesFacebook'

export interface FbRow {
  id: number
  storefront: string
  listing_id: string
  brand_id: number
  page_id: string | null
  platform: FbPlatform
  status: FbPostStatus
  post_kind: string
  block_reason: string | null
  warnings_json: string
  share_url: string
  caption: string
  image: string | null
  priority: number
  images_json: string
  title: string | null
  refs_json: string
  dry_run: number
  attempts: number
  next_try_at: string | null
  last_error: string | null
  fb_post_id: string | null
  fb_post_url: string | null
  posted_at: string | null
  created_at: string
  updated_at: string
}

const SETTINGS_KEY = 'facebook_settings'

/** Reads and writes for Facebook shares of Etsy listings. Nothing here touches the video Queue. */
export class FacebookStore {
  constructor(
    private db: Db,
    private sf = 'etsy',
  ) {}

  getSettings(): FbSettings {
    const r = this.db.prepare('SELECT value FROM venture_state WHERE storefront = ? AND key = ?').get(this.sf, SETTINGS_KEY) as { value: string | null } | undefined
    let saved: Partial<FbSettings>
    try {
      saved = r?.value ? JSON.parse(r.value) : {}
    } catch {
      saved = {}
    }
    return { ...FB_DEFAULTS, ...saved }
  }
  setSettings(patch: Partial<FbSettings>): FbSettings {
    const next = { ...this.getSettings(), ...patch }
    this.db
      .prepare('INSERT INTO venture_state (storefront, key, value) VALUES (?, ?, ?) ON CONFLICT(storefront, key) DO UPDATE SET value = excluded.value')
      .run(this.sf, SETTINGS_KEY, JSON.stringify(next))
    return next
  }

  saveIntent(listingId: string, intent: FbIntent): void {
    this.db
      .prepare('INSERT INTO venture_facebook_intents (storefront, listing_id, intent_json, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(storefront, listing_id) DO UPDATE SET intent_json = excluded.intent_json')
      .run(this.sf, listingId, JSON.stringify(intent), new Date().toISOString())
  }
  getIntent(listingId: string): FbIntent | null {
    const r = this.db.prepare('SELECT intent_json FROM venture_facebook_intents WHERE storefront = ? AND listing_id = ?').get(this.sf, listingId) as { intent_json: string } | undefined
    return r ? (JSON.parse(r.intent_json) as FbIntent) : null
  }

  insert(r: Omit<FbRow, 'id' | 'storefront' | 'created_at' | 'updated_at' | 'attempts' | 'next_try_at' | 'last_error' | 'fb_post_id' | 'fb_post_url' | 'posted_at'>, now: string): number {
    return Number(
      this.db
        .prepare(
          `INSERT INTO venture_facebook_posts (storefront, listing_id, brand_id, page_id, platform, status, post_kind, block_reason, warnings_json, share_url, caption, image, priority, dry_run, images_json, title, refs_json, created_at, updated_at)
           VALUES (@sf, @listing_id, @brand_id, @page_id, @platform, @status, @post_kind, @block_reason, @warnings_json, @share_url, @caption, @image, @priority, @dry_run, @images_json, @title, @refs_json, @now, @now)`,
        )
        .run({ ...r, sf: this.sf, now }).lastInsertRowid,
    )
  }
  get(id: number): FbRow | null {
    return (this.db.prepare('SELECT * FROM venture_facebook_posts WHERE id = ? AND storefront = ?').get(id, this.sf) as FbRow | undefined) ?? null
  }
  update(id: number, patch: Partial<FbRow>, now: string): void {
    const keys = Object.keys(patch).filter((k) => k !== 'id')
    if (!keys.length) return
    this.db.prepare(`UPDATE venture_facebook_posts SET ${keys.map((k) => `${k} = @${k}`).join(', ')}, updated_at = @now WHERE id = @id`).run({ ...patch, id, now })
  }
  list(statuses?: FbPostStatus[]): FbRow[] {
    const rows = this.db.prepare('SELECT * FROM venture_facebook_posts WHERE storefront = ? ORDER BY id DESC LIMIT 500').all(this.sf) as FbRow[]
    return statuses ? rows.filter((r) => statuses.includes(r.status)) : rows
  }
  forListing(listingId: string): FbRow[] {
    return this.db.prepare('SELECT * FROM venture_facebook_posts WHERE storefront = ? AND listing_id = ? ORDER BY id DESC').all(this.sf, listingId) as FbRow[]
  }
  /** Rows that block a repeat share of the same listing on the same Page. */
  recentFor(listingId: string, brandId: number, platform: FbPlatform, sinceIso: string): FbRow[] {
    return this.db
      .prepare(
        `SELECT * FROM venture_facebook_posts WHERE storefront = ? AND listing_id = ? AND brand_id = ? AND platform = ? AND created_at >= ?
         AND status IN ('needs_review','queued','posted')`,
      )
      .all(this.sf, listingId, brandId, platform, sinceIso) as FbRow[]
  }
  /** Posts and dry runs that went out on this Page since the given time, newest first. */
  sentSince(brandId: number, platform: FbPlatform, sinceIso: string): FbRow[] {
    return this.db
      .prepare(`SELECT * FROM venture_facebook_posts WHERE storefront = ? AND brand_id = ? AND platform = ? AND status IN ('posted','dry_run') AND posted_at >= ? ORDER BY posted_at DESC`)
      .all(this.sf, brandId, platform, sinceIso) as FbRow[]
  }
  /** Posts that went out with a link in them since the given time, for one Page or account. */
  linkPostsSince(brandId: number, platform: FbPlatform, sinceIso: string): number {
    const r = this.db
      .prepare(`SELECT COUNT(*) AS n FROM venture_facebook_posts WHERE storefront = ? AND brand_id = ? AND platform = ? AND status = 'posted' AND share_url != '' AND posted_at >= ?`)
      .get(this.sf, brandId, platform, sinceIso) as { n: number }
    return r.n
  }
  due(nowIso: string): FbRow[] {
    return this.db
      .prepare(`SELECT * FROM venture_facebook_posts WHERE storefront = ? AND status = 'queued' AND (next_try_at IS NULL OR next_try_at <= ?) ORDER BY priority DESC, id ASC`)
      .all(this.sf, nowIso) as FbRow[]
  }

  /** Small markers, for example which countdowns were already written. */
  getMark(key: string): boolean {
    return !!this.db.prepare('SELECT 1 FROM venture_state WHERE storefront = ? AND key = ?').get(this.sf, `fb_mark:${key}`)
  }
  setMark(key: string): void {
    this.db
      .prepare("INSERT INTO venture_state (storefront, key, value) VALUES (?, ?, '1') ON CONFLICT(storefront, key) DO NOTHING")
      .run(this.sf, `fb_mark:${key}`)
  }
}
