import { describe, expect, it } from 'vitest'
import { BotStore } from '../src/main/agent/bots'
import { handleAgentRequest } from '../src/main/agent/server'
import type { AgentServices } from '../src/main/agent/core'
import { Reconciler } from '../src/main/pipeline/reconcile'
import { pipelineSetup } from './pipelineHelpers'
import { VentureStore } from '../src/main/ventures/store'
import { DraftService } from '../src/main/ventures/drafts'
import { FacebookStore } from '../src/main/ventures/facebook/store'
import { FacebookPoster } from '../src/main/ventures/facebook/poster'

function setup() {
  const t = pipelineSetup({})
  const bots = new BotStore(t.env.db, () => t.env.clock.ms)
  const store = new VentureStore(t.env.db)
  const drafts = new DraftService({ store, live: () => null, audit: t.audit, defaultTaxonomy: () => null, defaultShippingProfile: () => null })
  const published: unknown[] = []
  const poster = new FacebookPoster({
    store: new FacebookStore(t.env.db),
    listing: () => null,
    pages: () => [{ brandId: 1, brandName: 'Expect Less', pageName: 'Expect Less', mode: 'live', hasInstagram: false }],
    publisher: { publishPhoto: async (a) => (published.push(a), { postId: 'x', url: 'u' }) },
    audit: t.audit,
    alert: () => {},
    now: () => t.env.clock.ms,
  })
  const s: AgentServices = {
    settings: t.env.settings, brands: t.env.brands, posts: t.env.posts, scheduler: t.env.scheduler, log: t.env.log,
    appVersion: 't', now: () => t.env.clock.ms, health: () => null, drops: t.drops, audit: t.audit, bots,
    reconciler: new Reconciler({ db: t.env.db, posts: t.env.posts, library: t.env.library, settings: t.env.settings, notify: () => {}, now: () => t.env.clock.ms }),
    ventureDrafts: () => drafts,
    ventureFacebook: () => poster,
  } as AgentServices
  const call = (token: string, method: string, path: string, body?: unknown) =>
    handleAgentRequest(s, () => 'owner-token', {
      method, url: path, port: 1,
      headers: { host: '127.0.0.1:1', authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: body === undefined ? '' : JSON.stringify(body),
    })
  return { ...t, bots, call, poster, published }
}
const good = { title: 'Planner', description: 'd', tags: ['a'], priceCents: 600, taxonomyId: 1 }

describe('Etsy draft routes over HTTP', () => {
  it('beth can create a draft, which stays pending with no shop, and it is audited', async () => {
    const t = setup()
    const { token } = t.bots.create('beth', [], 'orchestrator')
    const r = await t.call(token, 'POST', '/v1/ventures/etsy/drafts', good)
    expect(r.status).toBe(201)
    expect((r.body as any).pending).toBe(true)
    expect(t.audit.list().some((e) => e.action === 'ventures.draft.create' && e.actor === 'agent:beth')).toBe(true)
  })
  it('another bot is refused', async () => {
    const t = setup()
    const { token } = t.bots.create('scout', [], 'writer')
    expect((await t.call(token, 'POST', '/v1/ventures/etsy/drafts', good)).status).toBe(403)
  })
  it('a request that tries to set a state is refused and the refusal is audited', async () => {
    const t = setup()
    const { token } = t.bots.create('beth', [], 'orchestrator')
    const r = await t.call(token, 'POST', '/v1/ventures/etsy/drafts', { ...good, state: 'active' })
    expect(r.status).toBe(400)
    const e = t.audit.list().find((x) => x.action === 'api.denied' && x.target.includes('createEtsyDraft'))
    expect(e).toBeTruthy()
    expect(e!.actor).toBe('agent:beth')
  })
})

describe('Facebook shop post route over HTTP', () => {
  const body = { kind: 'tip', brandIds: [1], caption: 'How to print at home: choose Actual Size.' }
  it('beth can queue a post, it waits for approval, and nothing is sent to Facebook', async () => {
    const t = setup()
    const { token } = t.bots.create('beth', [], 'orchestrator')
    const r = await t.call(token, 'POST', '/v1/ventures/etsy/facebook/shop-posts', body)
    expect(r.status).toBe(201)
    expect((r.body as any).posts[0]).toMatchObject({ brandId: 1, platform: 'facebook', status: 'needs_review', postKind: 'tip' })
    expect(t.published).toHaveLength(0)
    expect(t.audit.list().some((e) => e.action === 'ventures.facebook.enqueue' && e.actor === 'agent:beth')).toBe(true)
  })
  it('another bot is refused and the refusal is audited', async () => {
    const t = setup()
    const { token } = t.bots.create('scout', [], 'writer')
    expect((await t.call(token, 'POST', '/v1/ventures/etsy/facebook/shop-posts', body)).status).toBe(403)
    expect(t.audit.list().some((e) => e.action === 'api.denied' && e.actor === 'agent:scout')).toBe(true)
  })
  it('refuses a picture that is a file path, an unknown field, and a bad word is returned as blocked', async () => {
    const t = setup()
    const { token } = t.bots.create('beth', [], 'orchestrator')
    expect((await t.call(token, 'POST', '/v1/ventures/etsy/facebook/shop-posts', { ...body, image: '/etc/passwd' })).status).toBe(400)
    expect((await t.call(token, 'POST', '/v1/ventures/etsy/facebook/shop-posts', { ...body, enabled: true })).status).toBe(400)
    const rude = await t.call(token, 'POST', '/v1/ventures/etsy/facebook/shop-posts', { ...body, caption: 'well shit' })
    expect((rude.body as any).posts[0].status).toBe('blocked')
  })
})
