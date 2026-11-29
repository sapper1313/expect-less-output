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
  { brandId: 1, brandName: 'Expect Less', pageName: 'Expect Less', mode: 'live' },
  { brandId: 2, brandName: 'Other Show', pageName: 'Other Page', mode: 'live' },
  { brandId: 3, brandName: 'Dry One', pageName: null, mode: 'dry_run' },
]

function harness(opts: { publisher?: FbPublisher; l?: Partial<ListingDetail> } = {}) {
  const store = new FacebookStore(makeEnv().db)
  const audits: string[] = []
  const alerts: string[] = []
  const published: Array<{ brandId: number; caption: string }> = []
  let now = NOON
  const publisher: FbPublisher = opts.publisher ?? { publishPhoto: async (a) => (published.push(a), { postId: 'p1', url: 'https://www.facebook.com/p1' }) }
  const poster = new FacebookPoster({
    store,
    listing: (id) => (id === '100' ? listing(opts.l) : null),
    pages: () => PAGES,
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
