/** Pure rules for putting an Etsy listing on a Facebook Page: safety gates, the Share & Save link and the caption. */

export interface ListingFacts {
  id: string
  title: string
  description: string
  tags: string[]
  priceCents: number
  product?: string
  /** true or false when known. undefined means nobody said. */
  mature?: boolean
  aiDisclosure?: boolean
}

export type Verdict = { ok: true; warnings: string[] } | { ok: false; reason: string }

const PROFANITY = [
  'fuck', 'fucking', 'fck', 'shit', 'bullshit', 'ass', 'asses', 'asshole', 'bitch', 'bastard', 'damn', 'damned', 'crap',
  'piss', 'dick', 'cock', 'pussy', 'cunt', 'slut', 'whore', 'sweary', 'swear word', 'swear words', 'expect less swear more', 'cupid can f',
]
const HELD_SLUGS = ['05-iphone-safety-sheets', '06-iphone-everyday-sheets']
const FAMILY_WORDS = [
  'word search', 'wordsearch', 'sudoku', 'cryptogram', 'puzzle', 'planner', 'tracker', 'log', 'binder', 'label', 'kids', 'preschool',
  'worksheet', 'spanish', 'christmas', 'new year', 'valentine', 'easter', 'holiday', 'party', 'game', 'trivia', 'bingo', 'gift exchange',
  'coloring', 'colouring', 'recipe', 'garden', 'running', 'vendor', 'cash stuffing', 'budget', 'debt', 'organizer', 'checklist', 'printable',
]

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const PROFANITY_RE = new RegExp(`(^|[^a-z])(${PROFANITY.map(esc).join('|')})([^a-z]|$)`, 'i')
const STARRED_RE = /f[*@#]ck|sh[*@#]t/i

/** The Etsy text and the words we plan to post, all checked together. */
export function scanProfanity(...texts: Array<string | undefined>): string | null {
  const t = texts.filter(Boolean).join(' \n ')
  const m = PROFANITY_RE.exec(t)
  if (m) return m[2].toLowerCase()
  const s = STARRED_RE.exec(t)
  return s ? s[0].toLowerCase() : null
}

/**
 * Hard gates. `trustFamilySafe` is for a person who ticked a Page by hand: it covers an unknown mature flag only.
 * A listing marked mature, a profane word and the held products are blocked either way.
 */
export function checkEligible(l: ListingFacts, caption: string | undefined, opts: { trustFamilySafe?: boolean } = {}): Verdict {
  if (l.mature === true) return { ok: false, reason: 'Marked mature. Mature listings never go to Facebook.' }
  if (l.mature === undefined && !opts.trustFamilySafe)
    return { ok: false, reason: 'The mature flag is missing, so it cannot be proven family safe.' }
  if (l.product && HELD_SLUGS.includes(l.product)) return { ok: false, reason: 'This product is held (no implied Apple link).' }
  const hit = scanProfanity(l.title, l.tags.join(' '), l.description, l.product, caption)
  if (hit) return { ok: false, reason: `Contains a word that is not allowed on Facebook posts ("${hit}").` }
  const hay = `${l.title} ${l.product ?? ''} ${l.tags.join(' ')}`.toLowerCase()
  const warnings: string[] = []
  if (!FAMILY_WORDS.some((w) => hay.includes(w))) warnings.push('Not in the usual family-safe product types. Check it before approving.')
  return { ok: true, warnings }
}

/** Share & Save needs the shop subdomain form, never www.etsy.com. */
export function shareUrl(subdomain: string, listingId: string): string {
  return `https://${subdomain.trim().toLowerCase()}.etsy.com/listing/${listingId}`
}

export const AI_LINE = 'Some designs were created with the help of AI tools, then edited and checked by us.'

const usd = (c: number) => `$${(c / 100).toFixed(2)}`
const titleCase = (s: string) => (s === s.toUpperCase() ? s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()) : s)

export function cleanHashtags(tags: string[] | undefined): string[] {
  const out = (tags ?? []).map((t) => t.replace(/^#/, '').toLowerCase().replace(/[^a-z0-9]/g, '')).filter(Boolean)
  return [...new Set(out)].slice(0, 5)
}

export function buildCaption(l: ListingFacts, link: string, o: { caption?: string; hashtags?: string[] } = {}): string {
  if (o.caption) return o.caption.includes(link) ? o.caption : `${o.caption}\n\n${link}`
  const tags = cleanHashtags(o.hashtags?.length ? o.hashtags : l.tags.slice(0, 3).concat(['printable', 'etsy']))
  const first = (l.description.split(/(?<=[.!?])\s/)[0] ?? '').replace(/\s+/g, ' ').slice(0, 220)
  return [
    titleCase(l.title),
    `${first} Instant download. Print at home, nothing ships.`.trim(),
    usd(l.priceCents),
    link,
    tags.map((t) => `#${t}`).join(' '),
    l.aiDisclosure === false ? '' : AI_LINE,
  ]
    .filter(Boolean)
    .join('\n\n')
}
