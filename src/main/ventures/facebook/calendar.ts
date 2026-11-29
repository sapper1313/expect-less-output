import { toEastern } from '@shared/time'

/** Holidays that countdown posts are written for. Dates are calendar days in Eastern time. */
export interface SeasonEvent {
  id: string
  name: string
  /** One short line for the countdown post. */
  line: string
  /** Words that make a listing fit the season, matched against the listing title. */
  keywords: string[]
  /** The date this year, as YYYY-MM-DD. */
  date: (year: number) => string
}

const pad = (n: number) => String(n).padStart(2, '0')
const ymd = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`

/** The nth weekday (0 is Sunday) of a month. */
function nthWeekday(year: number, month: number, weekday: number, nth: number): string {
  const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay()
  return ymd(year, month, 1 + ((weekday - first + 7) % 7) + (nth - 1) * 7)
}

/** Easter Sunday (the usual computus for the Gregorian calendar). */
function easter(year: number): string {
  const a = year % 19
  const b = Math.floor(year / 100)
  const c = year % 100
  const d = Math.floor(b / 4)
  const e = b % 4
  const f = Math.floor((b + 8) / 25)
  const g = Math.floor((b - f + 1) / 3)
  const h = (19 * a + b - d - g + 15) % 30
  const i = Math.floor(c / 4)
  const k = c % 4
  const l = (32 + 2 * e + 2 * i - h - k) % 7
  const m = Math.floor((a + 11 * h + 22 * l) / 451)
  const month = Math.floor((h + l - 7 * m + 114) / 31)
  const day = ((h + l - 7 * m + 114) % 31) + 1
  return ymd(year, month, day)
}

export const EVENTS: SeasonEvent[] = [
  { id: 'newyear', name: "New Year's Day", line: 'Fresh planners, trackers and goal sheets are ready to print.', keywords: ['new year', 'planner', 'tracker', 'goal'], date: (y) => ymd(y, 1, 1) },
  { id: 'valentine', name: "Valentine's Day", line: 'Cards, games and little printables for the people you love.', keywords: ['valentine', 'love', 'heart'], date: (y) => ymd(y, 2, 14) },
  { id: 'stpatrick', name: "St. Patrick's Day", line: 'Green-day printables and puzzles are ready.', keywords: ['patrick', 'shamrock', 'irish', 'lucky'], date: (y) => ymd(y, 3, 17) },
  { id: 'easter', name: 'Easter', line: 'Spring activities and printables for the whole family.', keywords: ['easter', 'spring', 'bunny'], date: easter },
  { id: 'mothersday', name: "Mother's Day", line: 'A thoughtful printable gift you can have today.', keywords: ['mother', 'mom', 'gift'], date: (y) => nthWeekday(y, 5, 0, 2) },
  { id: 'fathersday', name: "Father's Day", line: 'A printable gift that arrives instantly.', keywords: ['father', 'dad', 'gift'], date: (y) => nthWeekday(y, 6, 0, 3) },
  { id: 'backtoschool', name: 'Back to school', line: 'Worksheets, planners and labels to get the year started.', keywords: ['school', 'worksheet', 'kids', 'preschool', 'planner', 'label'], date: (y) => ymd(y, 8, 15) },
  { id: 'halloween', name: 'Halloween', line: 'Spooky puzzles and party games, ready to print.', keywords: ['halloween', 'spooky', 'ghost', 'pumpkin'], date: (y) => ymd(y, 10, 31) },
  { id: 'thanksgiving', name: 'Thanksgiving', line: 'Table games, kids activities and gratitude printables.', keywords: ['thanksgiving', 'gratitude', 'turkey', 'fall'], date: (y) => nthWeekday(y, 11, 4, 4) },
  { id: 'christmas', name: 'Christmas', line: 'Puzzles, games and planners to print for the holidays.', keywords: ['christmas', 'holiday', 'santa', 'winter'], date: (y) => ymd(y, 12, 25) },
]

const dayNumber = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number)
  return Math.round(Date.UTC(y, m - 1, d) / 86_400_000)
}
const easternDate = (nowMs: number) => toEastern(new Date(nowMs).toISOString()).toISODate()!

/** The next date (today counts) an event falls on, as YYYY-MM-DD. */
export function nextOccurrence(id: string, nowMs: number): string {
  const ev = EVENTS.find((e) => e.id === id)
  if (!ev) throw new Error(`Unknown event ${id}`)
  const today = easternDate(nowMs)
  const year = Number(today.slice(0, 4))
  const this_ = ev.date(year)
  return dayNumber(this_) >= dayNumber(today) ? this_ : ev.date(year + 1)
}

export interface DueCountdown {
  /** Stable for one event, year and lead, so a countdown is only written once. */
  key: string
  event: SeasonEvent
  daysLeft: number
  date: string
}

/** Events that are exactly one of the lead days away today. */
export function dueCountdowns(nowMs: number, leads: number[]): DueCountdown[] {
  const today = dayNumber(easternDate(nowMs))
  const out: DueCountdown[] = []
  for (const event of EVENTS) {
    const date = nextOccurrence(event.id, nowMs)
    const daysLeft = dayNumber(date) - today
    if (leads.includes(daysLeft)) out.push({ key: `${event.id}-${date.slice(0, 4)}-${daysLeft}`, event, daysLeft, date })
  }
  return out
}
