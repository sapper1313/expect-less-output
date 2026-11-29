import { describe, expect, it } from 'vitest'
import { makeEnv } from './helpers'
import { FacebookStore } from '../src/main/ventures/facebook/store'
import { FacebookPoster, type FbPublisher } from '../src/main/ventures/facebook/poster'
import { MetaApiError } from '../src/main/meta/graph'
import type { ListingDetail } from '../src/shared/ventures'
import type { FbPageChoice } from '../src/shared/venturesFacebook'

// 2026-06-10 16:00 UTC is 12:00 in New York, inside the default 11 to 17 window.
const NOON = Date.UTC(2026, 5, 10, 16, 0, 0)
const listing = (o: Partial<ListingDetail> = {}): ListingDetail => ({
  id: '100', title: 'Large Print Christmas Word Search', description: '25 puzzles. Big letters.', tags: ['wordsearch'], priceCents: 399,
  thumbUrl: null, currency: 'USD', views: 0, favorites: 0, quantity: 9, state: 'active', url: '', images: ['https://i.etsystatic.com/a.jpg'], priceHistory: [], sales: 0, ...o,
})
const PAGES: FbPageChoice[] = [
  { brandId: 1, brandName: 'Expect Less', pageName: 'Expect Less', mode: 'live', hasInstagram: true },
  { brandId: 2, brandName: 'Other Show', pageName: 'Other Page', mode: 'live', hasInstagram: false },
  { brandId: 3, brandName: 'Dry One', pageName: null, mode: 'dry_run', hasInstagram: false },
]

function harness(opts: { publisher?: FbPublisher; l?: Partial<ListingDetail> } = {}) {
  const store = new FacebookStore(makeEnv().db)
  const audits: string[] = []
  const alerts: string[] = []
  const published: Array<{ brandId: number; caption: string; images?: string[]; image?: string | null; via?: string }> = []
  let now = NOON
  const publisher: FbPublisher = opts.publisher ?? {
    publishPhoto: async (a) => (published.push({ ...a, via: 'photo' }), { postId: 'p1', url: 'https://www.facebook.com/p1' }),
    publishReel: async (a) => (published.push({ ...a, via: 'reel' }), { postId: 'r1', url: 'https://www.facebook.com/reel/r1' }),
    publishInstagram: async (a) => (published.push({ ...a, via: 'instagram' }), { postId: 'i1', url: 'https://www.instagram.com/p/i1/' }),
    publishInstagramReel: async (a) => (published.push({ ...a, via: 'instagram-reel' }), { postId: 'ir1', url: 'https://www.instagram.com/reel/ir1/' }),
  }
  const poster = new FacebookPoster({
    store,
    listing: (id) => (id === '100' ? listing(opts.l) : id === '200' ? listing({ id: '200', title: 'Weekly Planner Printable', images: ['https://i.etsystatic.com/b.jpg', 'https://i.etsystatic.com/b2.jpg'] }) : id === '404' ? null : listing({ id, title: id === '300' ? 'Kids Preschool Worksheets' : `Puzzle Book ${id}` })),
    pages: () => PAGES,
    activeListings: () => ['100', '200', '300'].map((id) => listing({ id, title: id === '100' ? 'Christmas Word Search' : id === '200' ? 'Christmas Planner' : 'Kids Worksheets', images: [`https://i.etsystatic.com/${id}.jpg`] })),
    publisher,
    audit: { write: (e) => void audits.push(e.action) },
    alert: (h) => void alerts.push(h),
    now: () => now,
  })
  return { store, poster, audits, alerts, published, setNow: (n: number) => (now = n) }
}

describe('FacebookPoster enqueue', () => {
  it('makes one row per ticked Page, and any brand with a Page can be chosen', async () => {
    const h = harness()
    h.store.saveIntent('100', { postToFacebook: true, mature: false })
    const rows = await h.poster.enqueue('100', { brandIds: [1, 2] })
    expect(rows.map((r) => r.brandId)).toEqual([1, 2])
    expect(rows.every((r) => r.status === 'needs_review')).toBe(true)
    expect(rows[0].shareUrl).toBe('https://expectlessmedia.etsy.com/listing/100')
  })
  it('uses the default Pages from settings when none are named, and does nothing when there are none', async () => {
    const h = harness()
    h.store.saveIntent('100', { postToFacebook: true, mature: false })
    expect(await h.poster.enqueue('100')).toEqual([])
    h.poster.setSettings({ defaultBrandIds: [2] })
    expect((await h.poster.enqueue('100')).map((r) => r.brandId)).toEqual([2])
  })
  it('ignores a brand that has no Facebook Page', async () => {
    const h = harness()
    h.store.saveIntent('100', { postToFacebook: true, mature: false })
    expect(await h.poster.enqueue('100', { brandIds: [99] })).toEqual([])
  })
  it('blocks mature listings, missing mature flags from beth and profane captions, whatever Page is ticked', async () => {
    const mature = harness()
    mature.store.saveIntent('100', { postToFacebook: true, mature: true })
    expect((await mature.poster.enqueue('100', { brandIds: [1] }))[0].status).toBe('blocked')
    const unknown = harness()
    expect((await unknown.poster.enqueue('100', { brandIds: [1] }))[0].status).toBe('blocked')
    const ticked = harness()
    expect((await ticked.poster.enqueue('100', { brandIds: [1], manual: true }))[0].status).toBe('needs_review')
    const rude = harness({ l: { title: 'Sweary Coloring Book' } })
    expect((await rude.poster.enqueue('100', { brandIds: [1], manual: true }))[0].status).toBe('blocked')
  })
  it('does not repeat the same listing on the same Page inside the dedupe window', async () => {
    const h = harness()
    h.store.saveIntent('100', { postToFacebook: true, mature: false })
    await h.poster.enqueue('100', { brandIds: [1] })
    expect(await h.poster.enqueue('100', { brandIds: [1] })).toEqual([])
    expect(await h.poster.enqueue('100', { brandIds: [2] })).toHaveLength(1)
  })
  it('onActivated never throws, and only acts when the draft was flagged', async () => {
    const h = harness()
    await h.poster.onActivated('100')
    expect(h.poster.list()).toHaveLength(0)
    h.store.saveIntent('100', { postToFacebook: true, mature: false, brandIds: [1] })
    await h.poster.onActivated('100')
    expect(h.poster.list()).toHaveLength(1)
    await expect(h.poster.onActivated('404')).resolves.toBeUndefined()
  })
})

describe('FacebookPoster review and publish', () => {
  async function queued(h: ReturnType<typeof harness>, brandId = 1) {
    h.store.saveIntent('100', { postToFacebook: true, mature: false })
    const [r] = await h.poster.enqueue('100', { brandIds: [brandId] })
    return h.poster.approve(r.id)
  }
  it('posts nothing while the kill switch is off', async () => {
    const h = harness()
    h.poster.setSettings({ dryRun: false })
    await queued(h)
    expect(await h.poster.tick()).toBe(0)
    expect(h.published).toHaveLength(0)
  })
  it('records a dry run without calling Facebook', async () => {
    const h = harness()
    h.poster.setSettings({ enabled: true })
    await queued(h)
    expect(await h.poster.tick()).toBe(1)
    expect(h.published).toHaveLength(0)
    expect(h.poster.list()[0].status).toBe('dry_run')
  })
  it('decides practice or real at the moment of posting, not when the post was queued', async () => {
    const h = harness()
    h.poster.setSettings({ enabled: true, dryRun: true })
    await queued(h)
    h.poster.setSettings({ dryRun: false })
    await h.poster.tick()
    expect(h.published).toHaveLength(1)
    expect(h.poster.list()[0].status).toBe('posted')
  })
  it('still practices on a Page that is not live, even with practice mode off', async () => {
    const h = harness()
    h.poster.setSettings({ enabled: true, dryRun: false })
    await queued(h, 3)
    await h.poster.tick()
    expect(h.published).toHaveLength(0)
    expect(h.poster.list()[0].status).toBe('dry_run')
  })
  it('posts for real when live, saves the post address, and keeps to one a day per Page', async () => {
    const h = harness()
    h.poster.setSettings({ enabled: true, dryRun: false })
    await queued(h)
    h.store.saveIntent('101', { postToFacebook: true, mature: false })
    expect(await h.poster.tick()).toBe(1)
    expect(h.poster.list()[0]).toMatchObject({ status: 'posted', fbPostUrl: 'https://www.facebook.com/p1' })
    expect(h.published[0].caption).toContain('expectlessmedia.etsy.com/listing/100')
    expect(await h.poster.tick()).toBe(0)
  })
  it('waits outside the Eastern posting window', async () => {
    const h = harness()
    h.poster.setSettings({ enabled: true })
    await queued(h)
    h.setNow(Date.UTC(2026, 5, 10, 5, 0, 0))
    expect(await h.poster.tick()).toBe(0)
  })
  it('refuses to approve a blocked row, or a caption that gained a bad word', async () => {
    const h = harness({ l: { title: 'Sweary Book' } })
    const [r] = await h.poster.enqueue('100', { brandIds: [1], manual: true })
    expect(() => h.poster.approve(r.id)).toThrow()
    const h2 = harness()
    h2.store.saveIntent('100', { postToFacebook: true, mature: false })
    const [r2] = await h2.poster.enqueue('100', { brandIds: [1] })
    expect(() => h2.poster.approve(r2.id, 'well shit')).toThrow()
  })
  it('retries a temporary Facebook error on the 5 minute step, then fails after three tries and alerts', async () => {
    const h = harness({ publisher: { publishPhoto: async () => { throw new MetaApiError('busy', 'transient', 1, 0) } } })
    h.poster.setSettings({ enabled: true, dryRun: false, maxPostsPerDay: 5, minHoursBetween: 0 })
    await queued(h)
    await h.poster.tick()
    expect(h.poster.list()[0]).toMatchObject({ status: 'queued', attempts: 1 })
    expect(await h.poster.tick()).toBe(0)
    h.setNow(NOON + 6 * 60_000)
    await h.poster.tick()
    h.setNow(NOON + 30 * 60_000)
    await h.poster.tick()
    expect(h.poster.list()[0].status).toBe('failed')
    expect(h.alerts).toHaveLength(1)
  })
  it('stops at once when the Meta login is dead', async () => {
    const h = harness({ publisher: { publishPhoto: async () => { throw new MetaApiError('expired', 'permanent', 190, 0, true) } } })
    h.poster.setSettings({ enabled: true, dryRun: false })
    await queued(h)
    await h.poster.tick()
    expect(h.poster.list()[0]).toMatchObject({ status: 'failed', attempts: 1 })
    expect(h.alerts[0]).toContain('reconnecting')
  })
  it('re-checks the safety gates at publish time', async () => {
    const h = harness()
    h.poster.setSettings({ enabled: true, dryRun: false })
    await queued(h)
    h.store.saveIntent('100', { postToFacebook: true, mature: true })
    await h.poster.tick()
    expect(h.poster.list()[0].status).toBe('blocked')
    expect(h.published).toHaveLength(0)
  })
})

describe('carousels', () => {
  it('makes a carousel when more than one picture is asked for, up to four', async () => {
    const h = harness()
    h.store.saveIntent('100', { postToFacebook: true, mature: false, images: ['/a.jpg', '/b.jpg', '/c.jpg', '/d.jpg', '/e.jpg'] })
    const [r] = await h.poster.enqueue('100', { brandIds: [1] })
    expect(r.postKind).toBe('carousel')
    expect(r.images).toEqual(['/a.jpg', '/b.jpg', '/c.jpg', '/d.jpg'])
  })
  it('a manual share can ask for the listing pictures as a carousel', async () => {
    const h = harness({ l: { images: ['https://x/1.jpg', 'https://x/2.jpg', 'https://x/3.jpg'] } })
    const [r] = await h.poster.enqueue('100', { brandIds: [1], manual: true, carousel: true })
    expect(r.postKind).toBe('carousel')
    expect(r.images).toHaveLength(3)
    const single = await h.poster.enqueue('100', { brandIds: [2], manual: true })
    expect(single[0].postKind).toBe('photo_link')
  })
  it('sends every picture to the publisher', async () => {
    const h = harness()
    h.poster.setSettings({ enabled: true, dryRun: false })
    h.store.saveIntent('100', { postToFacebook: true, mature: false, images: ['/a.jpg', '/b.jpg'] })
    const [r] = await h.poster.enqueue('100', { brandIds: [1] })
    h.poster.approve(r.id)
    await h.poster.tick()
    expect(h.published[0].images).toEqual(['/a.jpg', '/b.jpg'])
  })
})

describe('shop posts', () => {
  it('makes a weekly roundup of 2 to 5 listings with the shop link, as a carousel of their covers', async () => {
    const h = harness()
    const rows = await h.poster.enqueueShop({ kind: 'roundup', brandIds: [1, 2], listingIds: ['100', '200'] })
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({ postKind: 'roundup', status: 'needs_review', shareUrl: 'https://expectlessmedia.etsy.com' })
    expect(rows[0].caption).toContain('Large Print Christmas Word Search')
    expect(rows[0].caption).toContain('Weekly Planner Printable')
    expect(rows[0].caption).toContain('https://expectlessmedia.etsy.com')
    expect(rows[0].images).toHaveLength(2)
    await expect(h.poster.enqueueShop({ kind: 'roundup', brandIds: [1], listingIds: ['100'] })).rejects.toThrow()
    await expect(h.poster.enqueueShop({ kind: 'roundup', brandIds: [1], listingIds: ['100', '200', '300', '400', '500', '600'] })).rejects.toThrow()
  })
  it('a tip has no link unless asked, and keeps the words that were written', async () => {
    const h = harness()
    const [r] = await h.poster.enqueueShop({ kind: 'tip', brandIds: [1], caption: 'How to print at home: choose Actual Size.', title: 'Printing tip' })
    expect(r.caption).not.toContain('etsy.com')
    expect(r.listingTitle).toBe('Printing tip')
    expect(r.postKind).toBe('tip')
  })
  it('a sale announcement needs words and gets the shop link', async () => {
    const h = harness()
    const [r] = await h.poster.enqueueShop({ kind: 'sale', brandIds: [1], caption: '25% off this weekend only.' })
    expect(r.caption).toContain('https://expectlessmedia.etsy.com')
    await expect(h.poster.enqueueShop({ kind: 'sale', brandIds: [1], caption: '  ' })).rejects.toThrow()
  })
  it('blocks a bad word in the words, a mature or held listing in a roundup, and can still be approved when clean', async () => {
    const h = harness()
    const [rude] = await h.poster.enqueueShop({ kind: 'tip', brandIds: [1], caption: 'well shit' })
    expect(rude.status).toBe('blocked')
    h.store.saveIntent('200', { postToFacebook: false, mature: true })
    const [mature] = await h.poster.enqueueShop({ kind: 'roundup', brandIds: [1], listingIds: ['100', '200'] })
    expect(mature.status).toBe('blocked')
    h.store.saveIntent('200', { postToFacebook: false, mature: false, product: '05-iphone-safety-sheets' })
    const [held] = await h.poster.enqueueShop({ kind: 'roundup', brandIds: [1], listingIds: ['100', '200'] })
    expect(held.status).toBe('blocked')
  })
  it('goes out through the same switch, hours and daily limit as listing posts', async () => {
    const h = harness()
    h.poster.setSettings({ enabled: true, dryRun: false })
    const [r] = await h.poster.enqueueShop({ kind: 'tip', brandIds: [1], caption: 'Tip.' })
    h.poster.approve(r.id)
    expect(await h.poster.tick()).toBe(1)
    expect(h.published[0].caption).toContain('Tip.')
  })
  it('re-checks a roundup at posting time', async () => {
    const h = harness()
    h.poster.setSettings({ enabled: true, dryRun: false })
    const [r] = await h.poster.enqueueShop({ kind: 'roundup', brandIds: [1], listingIds: ['100', '200'] })
    h.poster.approve(r.id)
    h.store.saveIntent('200', { postToFacebook: false, mature: true })
    await h.poster.tick()
    expect(h.poster.list()[0].status).toBe('blocked')
    expect(h.published).toHaveLength(0)
  })
})

describe('Instagram', () => {
  it('adds an Instagram row beside the Facebook one when asked, only for a brand that has Instagram', async () => {
    const h = harness({ l: { images: ['https://i.etsystatic.com/a.jpg'] } })
    const rows = await h.poster.enqueue('100', { brandIds: [1, 2], manual: true, instagram: true })
    expect(rows.map((r) => `${r.brandId}:${r.platform}`)).toEqual(['1:facebook', '1:instagram', '2:facebook'])
  })
  it('keeps the daily limit apart for Facebook and Instagram on the same brand', async () => {
    const h = harness({ l: { images: ['https://i.etsystatic.com/a.jpg'] } })
    h.poster.setSettings({ enabled: true, dryRun: false, reviewFirst: false })
    await h.poster.enqueue('100', { brandIds: [1], manual: true, instagram: true })
    expect(await h.poster.tick()).toBe(2)
    expect(h.published.map((p) => p.via).sort()).toEqual(['instagram', 'photo'])
  })
  it('gives Instagram only the web pictures, falling back to the Etsy ones', async () => {
    const h = harness({ l: { images: ['https://i.etsystatic.com/a.jpg'] } })
    h.poster.setSettings({ enabled: true, dryRun: false, reviewFirst: false })
    h.store.saveIntent('100', { postToFacebook: true, mature: false, images: ['/local/cover.jpg'] })
    await h.poster.enqueue('100', { brandIds: [1], instagram: true })
    await h.poster.tick()
    expect(h.published.find((p) => p.via === 'instagram')?.images).toEqual(['https://i.etsystatic.com/a.jpg'])
  })
})

describe('Reels from listing pictures', () => {
  it('makes a reel row from the listing pictures', async () => {
    const h = harness({ l: { images: ['https://i.etsystatic.com/a.jpg', 'https://i.etsystatic.com/b.jpg'] } })
    const [r] = await h.poster.enqueue('100', { brandIds: [1], manual: true, reel: true })
    expect(r).toMatchObject({ postKind: 'reel', platform: 'facebook' })
    expect(r.images).toHaveLength(2)
  })
  it('blocks a reel when the listing has no picture', async () => {
    const h = harness({ l: { images: [] } })
    const [r] = await h.poster.enqueue('100', { brandIds: [1], manual: true, reel: true })
    expect(r.status).toBe('blocked')
  })
  it('publishes through the reel path', async () => {
    const h = harness({ l: { images: ['https://i.etsystatic.com/a.jpg', 'https://i.etsystatic.com/b.jpg'] } })
    h.poster.setSettings({ enabled: true, dryRun: false, reviewFirst: false })
    await h.poster.enqueue('100', { brandIds: [1], manual: true, reel: true })
    await h.poster.tick()
    expect(h.published[0].via).toBe('reel')
  })
})

describe('auto suggest', () => {
  it('puts a family safe listing in the review list when it goes live, even though nobody flagged it', async () => {
    const h = harness()
    h.poster.setSettings({ autoSuggest: true, defaultBrandIds: [1], reviewFirst: false })
    h.store.saveIntent('100', { postToFacebook: false, mature: false })
    await h.poster.onActivated('100')
    expect(h.poster.list()[0].status).toBe('needs_review')
  })
  it('does nothing when it is off, for an unknown or mature flag, or with no default Pages', async () => {
    const off = harness()
    off.poster.setSettings({ defaultBrandIds: [1] })
    off.store.saveIntent('100', { postToFacebook: false, mature: false })
    await off.poster.onActivated('100')
    expect(off.poster.list()).toHaveLength(0)
    const unknown = harness()
    unknown.poster.setSettings({ autoSuggest: true, defaultBrandIds: [1] })
    unknown.store.saveIntent('100', { postToFacebook: false })
    await unknown.poster.onActivated('100')
    expect(unknown.poster.list()).toHaveLength(0)
    const none = harness()
    none.poster.setSettings({ autoSuggest: true })
    none.store.saveIntent('100', { postToFacebook: false, mature: false })
    await none.poster.onActivated('100')
    expect(none.poster.list()).toHaveLength(0)
  })
})

describe('seasonal countdowns', () => {
  const DEC11 = Date.UTC(2026, 11, 11, 17, 0, 0)
  it('writes a countdown for the default Pages on a lead day, with matching listing covers, once', async () => {
    const h = harness()
    h.setNow(DEC11)
    h.poster.setSettings({ enabled: true, autoCountdowns: true, defaultBrandIds: [1], windowStartHour: 0, windowEndHour: 24 })
    await h.poster.tick()
    const rows = h.poster.list()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ postKind: 'countdown', status: 'needs_review' })
    expect(rows[0].caption).toContain('14 days')
    expect(rows[0].caption).toContain('Christmas')
    expect(rows[0].images.length).toBeGreaterThan(0)
    await h.poster.tick()
    h.setNow(DEC11 + 3 * 3_600_000)
    await h.poster.tick()
    expect(h.poster.list()).toHaveLength(1)
  })
  it('does nothing when the switch or the option is off, or no Pages are set', async () => {
    for (const patch of [{ autoCountdowns: false }, { enabled: false }, { defaultBrandIds: [] as number[] }]) {
      const h = harness()
      h.setNow(DEC11)
      h.poster.setSettings({ enabled: true, autoCountdowns: true, defaultBrandIds: [1], ...patch })
      await h.poster.tick()
      expect(h.poster.list()).toHaveLength(0)
    }
  })
})

describe('Instagram Reels', () => {
  it('makes an Instagram reel row beside the Facebook one, from any pictures', async () => {
    const h = harness({ l: { images: ['https://i.etsystatic.com/a.jpg', 'https://i.etsystatic.com/b.jpg'] } })
    const rows = await h.poster.enqueue('100', { brandIds: [1], manual: true, reel: true, instagram: true })
    expect(rows.map((r) => `${r.platform}:${r.postKind}`)).toEqual(['facebook:reel', 'instagram:reel'])
  })
  it('publishes the Instagram reel through its own path', async () => {
    const h = harness({ l: { images: ['https://i.etsystatic.com/a.jpg', 'https://i.etsystatic.com/b.jpg'] } })
    h.poster.setSettings({ enabled: true, dryRun: false, reviewFirst: false })
    await h.poster.enqueue('100', { brandIds: [1], manual: true, reel: true, instagram: true })
    await h.poster.tick()
    expect(h.published.map((p) => p.via).sort()).toEqual(['instagram-reel', 'reel'])
  })
})

describe('link budget', () => {
  const link = async (h: ReturnType<typeof harness>, id: string) => {
    h.store.saveIntent(id, { postToFacebook: true, mature: false })
    const [r] = await h.poster.enqueue(id, { brandIds: [1] })
    return r.status === 'needs_review' ? h.poster.approve(r.id) : r
  }
  it('lets only the monthly number of posts with a link go out, but still posts those without', async () => {
    const h = harness()
    h.poster.setSettings({ enabled: true, dryRun: false, reviewFirst: false, maxPostsPerDay: 3, minHoursBetween: 0, linkBudgetMode: 'on', monthlyLinkBudget: 1 })
    await link(h, '100')
    await link(h, '200')
    await h.poster.tick()
    expect(h.published).toHaveLength(1)
    const [tip] = await h.poster.enqueueShop({ kind: 'tip', brandIds: [1], caption: 'A tip, no link.' })
    h.poster.approve(tip.id)
    await h.poster.tick()
    expect(h.published.map((p) => p.caption.includes('etsy.com'))).toEqual([true, false])
    // next month the budget is fresh again
    h.setNow(Date.UTC(2026, 6, 10, 16, 0, 0))
    await h.poster.tick()
    expect(h.published).toHaveLength(3)
  })
  it('does not limit anything when it is off', async () => {
    const h = harness()
    h.poster.setSettings({ enabled: true, dryRun: false, reviewFirst: false, maxPostsPerDay: 3, minHoursBetween: 0, monthlyLinkBudget: 1 })
    await link(h, '100')
    await link(h, '200')
    await h.poster.tick()
    await h.poster.tick()
    expect(h.published).toHaveLength(2)
  })
})
