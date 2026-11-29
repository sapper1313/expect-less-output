import { COPY } from '@shared/copy'
import type { FbPostRow } from '@shared/venturesFacebook'

export type SortKey = 'listing' | 'page' | 'status' | 'added' | 'posted'
export type SortDir = 'asc' | 'desc'

const text = (s: string) => s.toLowerCase()

/** A sorted copy. Posts with no posted date stay at the bottom whichever way it is sorted. */
export function sortPosts(rows: FbPostRow[], key: SortKey, dir: SortDir): FbPostRow[] {
  const sign = dir === 'asc' ? 1 : -1
  return [...rows].sort((x, y) => {
    if (key === 'posted') {
      if (!x.postedAt || !y.postedAt) return x.postedAt === y.postedAt ? 0 : x.postedAt ? -1 : 1
      return sign * x.postedAt.localeCompare(y.postedAt)
    }
    const v = (r: FbPostRow) =>
      key === 'listing' ? text(r.listingTitle) : key === 'page' ? text(r.brandName) : key === 'status' ? text(COPY.ventures.facebook.status[r.status]) : r.createdAt
    return sign * v(x).localeCompare(v(y))
  })
}
