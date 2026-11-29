import { describe, expect, it } from 'vitest'
import { AI_LINE, buildCaption, checkEligible, scanProfanity, shareUrl, type ListingFacts } from '../src/main/ventures/facebook/rules'

const base: ListingFacts = { id: '1', title: 'Large Print Christmas Word Search', description: '25 puzzles with big letters. Letter and A4.', tags: ['wordsearch', 'christmas'], priceCents: 399, mature: false }

describe('checkEligible', () => {
  it('lets a family safe listing through', () => {
    expect(checkEligible(base, undefined)).toEqual({ ok: true, warnings: [] })
  })
  it('blocks mature and an unknown mature flag, but trusts a person who ticked the box', () => {
    expect(checkEligible({ ...base, mature: true }, undefined).ok).toBe(false)
    expect(checkEligible({ ...base, mature: undefined }, undefined).ok).toBe(false)
    expect(checkEligible({ ...base, mature: undefined }, undefined, { trustFamilySafe: true }).ok).toBe(true)
  })
  it('never lets mature through, even when trusted', () => {
    expect(checkEligible({ ...base, mature: true }, undefined, { trustFamilySafe: true }).ok).toBe(false)
  })
  it('blocks profanity in the title, tags, description, slug or caption', () => {
    expect(checkEligible({ ...base, title: 'Sweary Coloring Book' }, undefined).ok).toBe(false)
    expect(checkEligible({ ...base, tags: ['shit'] }, undefined).ok).toBe(false)
    expect(checkEligible(base, 'what the f*ck').ok).toBe(false)
    expect(scanProfanity('Classic assortment')).toBeNull()
    expect(scanProfanity('Bassett hound')).toBeNull()
  })
  it('blocks the held iPhone products', () => {
    expect(checkEligible({ ...base, product: '05-iphone-safety-sheets' }, undefined).ok).toBe(false)
  })
  it('warns, but allows, a product outside the usual types', () => {
    const v = checkEligible({ ...base, title: 'Mystery Widget', tags: ['widget'] }, undefined)
    expect(v.ok && v.warnings.length).toBe(1)
  })
})

describe('shareUrl and buildCaption', () => {
  it('uses the shop subdomain, never www', () => {
    expect(shareUrl('ExpectLessMedia', '42')).toBe('https://expectlessmedia.etsy.com/listing/42')
  })
  it('fills the template with the link, price, 3 to 5 hashtags and the AI line', () => {
    const c = buildCaption(base, shareUrl('expectlessmedia', '1'))
    expect(c).toContain('https://expectlessmedia.etsy.com/listing/1')
    expect(c).toContain('$3.99')
    expect(c).toContain('Instant download')
    expect(c).toContain(AI_LINE)
    expect((c.match(/#\w+/g) ?? []).length).toBeLessThanOrEqual(5)
    expect(c).not.toContain('www.etsy.com')
  })
  it('drops the AI line when the product did not use AI, and keeps a custom caption but adds the link', () => {
    expect(buildCaption({ ...base, aiDisclosure: false }, 'L')).not.toContain(AI_LINE)
    expect(buildCaption(base, 'L', { caption: 'Hello' })).toBe('Hello\n\nL')
  })
})
