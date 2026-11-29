import { describe, expect, it } from 'vitest'
import { makeEnv } from './helpers'
import { VentureStore } from '../src/main/ventures/store'
import { DraftService, type DraftClient } from '../src/main/ventures/drafts'
import { FacebookStore } from '../src/main/ventures/facebook/store'
import { FacebookPoster } from '../src/main/ventures/facebook/poster'
import { DraftListingBody, UpdateDraftBody } from '../src/shared/agentSchemas'

const beth = { kind: 'bot', actor: 'beth', bot: { name: 'beth', role: 'orchestrator', channels: [] } } as any
const input = { title: 'Large Print Christmas Word Search', description: '25 puzzles. Big letters.', tags: ['wordsearch'], priceCents: 399, images: [], taxonomyId: 1 }

function setup(o: { live?: boolean; onActivatedThrows?: boolean } = {}) {
  const env = makeEnv()
  const store = new VentureStore(env.db)
  const fbStore = new FacebookStore(env.db)
  const client: DraftClient = {
    createDraft: async (_s, _f, existing) => ({ listingId: existing ?? '9001' }),
    listingState: async () => 'draft',
    updateDraft: async () => {},
    activateListing: async () => {},
  }
  const poster = new FacebookPoster({
    store: fbStore,
    listing: (id) => store.getListing('etsy', id),
    pages: () => [{ brandId: 1, brandName: 'Expect Less', pageName: 'Expect Less', mode: 'live', hasInstagram: false }],
    publisher: { publishPhoto: async () => ({ postId: 'x', url: 'u' }) },
    audit: { write: () => {} },
    alert: () => {},
  })
  const svc = new DraftService({
    store,
    live: () => (o.live === false ? null : { client, shopId: '55' }),
    audit: { write: () => {} },
    defaultTaxonomy: () => null,
    defaultShippingProfile: () => null,
    facebook: {
      saveIntent: (id, i) => fbStore.saveIntent(id, i),
      getIntent: (id) => fbStore.getIntent(id),
      onActivated: async (id) => {
        if (o.onActivatedThrows) throw new Error('facebook is down')
        await poster.onActivated(id)
      },
    },
  })
  return { svc, poster, fbStore }
}

describe('draft schema, Facebook fields', () => {
  it('accepts them and refuses unknown ones', () => {
    expect(DraftListingBody.safeParse({ ...input, mature: false, postToFacebook: true, facebook: { brandIds: [1, 5], hashtags: ['a'] } }).success).toBe(true)
    expect(DraftListingBody.safeParse({ ...input, facebook: { nope: 1 } }).success).toBe(false)
    expect(UpdateDraftBody.safeParse({ postToFacebook: true }).success).toBe(true)
  })
})

describe('DraftService with Facebook', () => {
  it('shares to the named Pages after a successful activation', async () => {
    const { svc, poster } = setup()
    await svc.create(beth, { ...input, mature: false, postToFacebook: true, facebook: { brandIds: [1] } })
    expect(poster.list()).toHaveLength(0)
    await svc.activate(beth, '9001')
    expect(poster.list()).toHaveLength(1)
  })
  it('does nothing for Facebook when the draft was not flagged', async () => {
    const { svc, poster } = setup()
    await svc.create(beth, input)
    await svc.activate(beth, '9001')
    expect(poster.list()).toHaveLength(0)
  })
  it('never lets a Facebook problem change the answer to an activation', async () => {
    const { svc } = setup({ onActivatedThrows: true })
    await svc.create(beth, { ...input, mature: false, postToFacebook: true })
    expect(await svc.activate(beth, '9001')).toEqual({ id: '9001', state: 'active', url: 'https://www.etsy.com/listing/9001' })
  })
  it('lets the Facebook choices change on a draft before it is activated, without asking Etsy', async () => {
    const { svc, poster } = setup()
    await svc.create(beth, { ...input, mature: false })
    await svc.update(beth, '9001', { postToFacebook: true, facebook: { brandIds: [1] } })
    await svc.activate(beth, '9001')
    expect(poster.list()).toHaveLength(1)
  })
  it('keeps the choices of a draft that waited for the shop to be connected', async () => {
    const { svc, fbStore } = setup({ live: false })
    const r = await svc.create(beth, { ...input, mature: false, postToFacebook: true, facebook: { brandIds: [1] } })
    expect(r.id).toMatch(/^pending-/)
    expect(fbStore.getIntent(r.id)?.postToFacebook).toBe(true)
  })
})
