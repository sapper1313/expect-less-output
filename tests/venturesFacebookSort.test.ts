import { describe, expect, it } from 'vitest'
import { sortPosts } from '../src/renderer/src/ventures/sortPosts'
import type { FbPostRow } from '../src/shared/venturesFacebook'

const row = (o: Partial<FbPostRow>): FbPostRow => ({
  id: 1, listingId: '1', listingTitle: 'B', brandId: 1, brandName: 'Page B', pageName: null, status: 'queued', postKind: 'photo_link', platform: 'facebook', images: [],
  blockReason: null, warnings: [], shareUrl: '', caption: '', image: null, priority: 50, dryRun: false, attempts: 0, lastError: null,
  fbPostUrl: null, postedAt: null, createdAt: '2026-11-28T10:00:00.000Z', ...o,
})
const a = row({ id: 1, listingTitle: 'apple', brandName: 'Zed', status: 'posted', createdAt: '2026-11-28T10:00:00.000Z', postedAt: '2026-11-29T16:00:00.000Z' })
const b = row({ id: 2, listingTitle: 'Banana', brandName: 'Alpha', status: 'needs_review', createdAt: '2026-11-28T12:00:00.000Z', postedAt: null })
const c = row({ id: 3, listingTitle: 'cherry', brandName: 'Mid', status: 'failed', createdAt: '2026-11-28T11:00:00.000Z', postedAt: '2026-11-30T16:00:00.000Z' })
const ids = (r: FbPostRow[]) => r.map((x) => x.id)

describe('sortPosts', () => {
  it('sorts text columns ascending and descending without caring about case', () => {
    expect(ids(sortPosts([c, a, b], 'listing', 'asc'))).toEqual([1, 2, 3])
    expect(ids(sortPosts([c, a, b], 'listing', 'desc'))).toEqual([3, 2, 1])
    expect(ids(sortPosts([c, a, b], 'page', 'asc'))).toEqual([2, 3, 1])
  })
  it('sorts status by the words shown to the person', () => {
    expect(ids(sortPosts([a, b, c], 'status', 'asc'))).toEqual([3, 2, 1])
  })
  it('sorts dates, and always puts posts without a posted date last', () => {
    expect(ids(sortPosts([a, b, c], 'added', 'asc'))).toEqual([1, 3, 2])
    expect(ids(sortPosts([a, b, c], 'added', 'desc'))).toEqual([2, 3, 1])
    expect(ids(sortPosts([a, b, c], 'posted', 'asc'))).toEqual([1, 3, 2])
    expect(ids(sortPosts([a, b, c], 'posted', 'desc'))).toEqual([3, 1, 2])
  })
  it('does not change the list it was given', () => {
    const list = [c, a, b]
    sortPosts(list, 'listing', 'asc')
    expect(ids(list)).toEqual([3, 1, 2])
  })
})
