import { describe, expect, it } from 'vitest'
import { BotStore } from '../src/main/agent/bots'
import { handleAgentRequest } from '../src/main/agent/server'
import type { AgentServices } from '../src/main/agent/core'
import { Reconciler } from '../src/main/pipeline/reconcile'
import { pipelineSetup } from './pipelineHelpers'
import { FacebookStore } from '../src/main/ventures/facebook/store'
import { FacebookPoster } from '../src/main/ventures/facebook/poster'

function setup() {
  const t = pipelineSetup({})
  const bots = new BotStore(t.env.db, () => t.env.clock.ms)
  const poster = new FacebookPoster({
    store: new FacebookStore(t.env.db),
    listing: () => null,
    pages: () => [{ brandId: 1, brandName: 'Expect Less', pageName: 'Expect Less', mode: 'live', hasInstagram: false }],
    publisher: { publishPhoto: async () => ({ postId: 'x', url: 'u' }) },
    audit: t.audit,
    alert: () => {},
    now: () => t.env.clock.ms,
  })
  const s: AgentServices = {
    settings: t.env.settings, brands: t.env.brands, posts: t.env.posts, scheduler: t.env.scheduler, log: t.env.log,
    appVersion: 't', now: () => t.env.clock.ms, health: () => null, drops: t.drops, audit: t.audit, bots,
    reconciler: new Reconciler({ db: t.env.db, posts: t.env.posts, library: t.env.library, settings: t.env.settings, notify: () => {}, now: () => t.env.clock.ms }),
    ventureFacebook: () => poster,
  } as AgentServices
  const call = (token: string, path: string) =>
    handleAgentRequest(s, () => 'owner-token', { method: 'GET', url: path, port: 1, headers: { host: '127.0.0.1:1', authorization: `Bearer ${token}` }, body: '' })
  return { bots, poster, call }
}

describe('Facebook post report route', () => {
  it('lets beth read what was posted, blocked and waiting, with counts, and nothing secret', async () => {
    const t = setup()
    await t.poster.enqueueShop({ kind: 'tip', brandIds: [1], caption: 'A tip.' })
    await t.poster.enqueueShop({ kind: 'tip', brandIds: [1], caption: 'well shit' })
    const { token } = t.bots.create('beth', [], 'orchestrator')
    const r = await t.call(token, '/v1/ventures/etsy/facebook/posts')
    expect(r.status).toBe(200)
    const b = r.body as any
    expect(b.counts).toMatchObject({ needs_review: 1, blocked: 1 })
    expect(b.posts).toHaveLength(2)
    expect(JSON.stringify(b)).not.toMatch(/token/i)
  })
  it('filters by status, and refuses another bot', async () => {
    const t = setup()
    await t.poster.enqueueShop({ kind: 'tip', brandIds: [1], caption: 'A tip.' })
    const { token } = t.bots.create('beth', [], 'orchestrator')
    const only = await t.call(token, '/v1/ventures/etsy/facebook/posts?status=blocked')
    expect((only.body as any).posts).toHaveLength(0)
    const other = t.bots.create('scout', [], 'writer')
    expect((await t.call(other.token, '/v1/ventures/etsy/facebook/posts')).status).toBe(403)
  })
})
