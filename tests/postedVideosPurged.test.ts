import { describe, expect, it } from 'vitest'
import { makeEnv } from './helpers'

describe('Posted Videos list', () => {
  it('still shows a posted video after its file was cleaned up, but the queue lists do not', () => {
    const env = makeEnv(Date.UTC(2026, 9, 5, 16, 0, 0))
    const at = new Date(env.clock.ms - 60 * 86_400_000).toISOString()
    env.db
      .prepare("INSERT INTO posts (brand_id, video_path, title, caption, status, scheduled_at_utc, media_purged_at) VALUES (1, 'x/a.mp4', 'old one', 'c', 'posted', ?, ?)")
      .run(at, at)
    const id = (env.db.prepare('SELECT id FROM posts ORDER BY id DESC LIMIT 1').get() as { id: number }).id
    env.db.prepare("INSERT INTO post_targets (post_id, platform, status, posted_at_utc) VALUES (?, 'youtube', 'posted', ?)").run(id, at)
    expect(env.posts.list({ status: 'live' }).map((p) => p.id)).toContain(id)
    expect(env.posts.list({ status: 'recent' }).map((p) => p.id)).not.toContain(id)
  })
})
