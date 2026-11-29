import { describe, expect, it } from 'vitest'
import { dueCountdowns, EVENTS, nextOccurrence } from '../src/main/ventures/facebook/calendar'

// Noon Eastern on a date (EST, UTC-5, in these winter and early spring dates).
const noon = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d, 17, 0, 0)

describe('seasonal calendar', () => {
  it('knows the moving holidays', () => {
    expect(nextOccurrence('easter', noon(2027, 1, 5))).toBe('2027-03-28')
    expect(nextOccurrence('mothersday', noon(2027, 1, 5))).toBe('2027-05-09')
    expect(nextOccurrence('thanksgiving', noon(2026, 10, 1))).toBe('2026-11-26')
    expect(nextOccurrence('christmas', noon(2026, 12, 26))).toBe('2027-12-25')
  })
  it('lists an event when it is exactly one of the lead days away', () => {
    const due = dueCountdowns(noon(2026, 12, 11), [14, 7])
    const xmas = due.find((d) => d.event.id === 'christmas')
    expect(xmas).toMatchObject({ key: 'christmas-2026-14', daysLeft: 14 })
    expect(due.some((d) => d.event.id === 'newyear')).toBe(false)
  })
  it('counts into the new year', () => {
    expect(dueCountdowns(noon(2026, 12, 20), [12]).map((d) => d.key)).toContain('newyear-2027-12')
  })
  it('gives nothing on a day that is not a lead day', () => {
    expect(dueCountdowns(noon(2026, 12, 12), [14, 7])).toEqual([])
  })
  it('every event has words and a few matching listing keywords', () => {
    for (const e of EVENTS) {
      expect(e.name.length).toBeGreaterThan(2)
      expect(e.line.length).toBeGreaterThan(5)
      expect(e.keywords.length).toBeGreaterThan(0)
    }
  })
})
