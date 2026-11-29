/** Shared shapes for sharing Etsy listings on Facebook Pages (ELS Ventures). */

export type FbPlatform = 'facebook' | 'instagram'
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
  /** A listing that goes live (and is marked family safe) is put in the review list even if nobody flagged it. */
  autoSuggest: boolean
  /** Writes a countdown post before holidays by itself, into the review list. */
  autoCountdowns: boolean
  /** How many days before a holiday a countdown is written. */
  countdownLeadDays: number[]
  /** Off, or on: only monthlyLinkBudget posts that contain a link go out each month (posts without a link are not limited). */
  linkBudgetMode: 'off' | 'on'
  monthlyLinkBudget: number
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
  autoSuggest: false,
  autoCountdowns: false,
  countdownLeadDays: [14, 7],
  linkBudgetMode: 'off',
  monthlyLinkBudget: 2,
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
  /** Also post it on the Instagram account of each chosen brand (when it has one). */
  instagram?: boolean
  /** Also make a Reel from the listing pictures. */
  reel?: boolean
}

export type FbPostKind = 'photo_link' | 'carousel' | 'reel' | 'roundup' | 'sale' | 'countdown' | 'tip'
/** Posts that are about the shop, not about one listing. */
export type FbShopKind = 'roundup' | 'sale' | 'countdown' | 'tip'

export interface FbShopPostInput {
  kind: FbShopKind
  brandIds: number[]
  /** Required for sale, countdown and tip. A roundup builds its own words when this is empty. */
  caption?: string
  /** A roundup needs 2 to 5 of these. Other kinds may name some to borrow a picture from. */
  listingIds?: string[]
  /** Defaults to on for roundup and sale, off for countdown and tip. */
  includeLink?: boolean
  /** A web address or an allowed file path. Optional. */
  image?: string
  /** A short name shown in the list. */
  title?: string
  /** Also post on the Instagram of each chosen brand that has one. */
  instagram?: boolean
}

export interface FbPostRow {
  id: number
  listingId: string
  listingTitle: string
  brandId: number
  brandName: string
  pageName: string | null
  platform: FbPlatform
  status: FbPostStatus
  postKind: FbPostKind
  /** Every picture of the post (a carousel has several). */
  images: string[]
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
  /** The brand also has an Instagram account connected. */
  hasInstagram: boolean
}
