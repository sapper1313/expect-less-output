/** Shared shapes for sharing Etsy listings on Facebook Pages (ELS Ventures). */

export type FbPostStatus = 'needs_review' | 'queued' | 'posted' | 'dry_run' | 'blocked' | 'skipped' | 'failed'

export interface FbSettings {
  /** Kill switch. While off nothing is posted, but listings can still be ticked and reviewed. */
  enabled: boolean
  /** Pages (brand ids) a flagged listing goes to when beth does not name any. */
  defaultBrandIds: number[]
  reviewFirst: boolean
  dryRun: boolean
  /** Per Page, in any 24 hours. */
  maxPostsPerDay: number
  minHoursBetween: number
  dedupeDays: number
  /** The shop's address name, for the Share & Save link: https://<name>.etsy.com/listing/<id>. */
  shopSubdomain: string
  /** Eastern hours (0 to 23) a post may go out in. */
  windowStartHour: number
  windowEndHour: number
}

export const FB_DEFAULTS: FbSettings = {
  enabled: false,
  defaultBrandIds: [],
  reviewFirst: true,
  dryRun: true,
  maxPostsPerDay: 1,
  minHoursBetween: 4,
  dedupeDays: 14,
  shopSubdomain: 'expectlessmedia',
  windowStartHour: 11,
  windowEndHour: 17,
}

/** What beth (or a person) asks for on a draft. Stored until the listing goes live. */
export interface FbIntent {
  postToFacebook: boolean
  mature?: boolean
  product?: string
  aiDisclosure?: boolean
  /** Which Pages. Any brand with a Facebook Page connected. Empty means the default Pages in settings. */
  brandIds?: number[]
  caption?: string
  hashtags?: string[]
  /** Local picture paths (must be allowed draft files). The first is the cover. */
  images?: string[]
  priority?: number
}

export interface FbPostRow {
  id: number
  listingId: string
  listingTitle: string
  brandId: number
  brandName: string
  pageName: string | null
  status: FbPostStatus
  postKind: string
  blockReason: string | null
  warnings: string[]
  shareUrl: string
  caption: string
  image: string | null
  priority: number
  dryRun: boolean
  attempts: number
  lastError: string | null
  fbPostUrl: string | null
  postedAt: string | null
  createdAt: string
}

/** A Page a listing can be shared to. */
export interface FbPageChoice {
  brandId: number
  brandName: string
  pageName: string | null
  /** dry_run or live. */
  mode: string
}
