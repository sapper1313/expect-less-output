import { spawnSync } from 'child_process'
import { existsSync, mkdtempSync, readFileSync, statSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import { makeSlideshow, slideshowArgs } from '../src/main/ventures/facebook/slideshow'

describe('slideshowArgs', () => {
  it('makes one 9:16 clip per picture, joined, with a sensible length', () => {
    const a = slideshowArgs(['/a.png', '/b.png', '/c.png'], '/out.mp4', 3)
    expect(a.filter((x) => x === '-i')).toHaveLength(3)
    const graph = a[a.indexOf('-filter_complex') + 1]
    expect(graph).toContain('1080:1920')
    expect(graph).toContain('concat=n=3')
    expect(a).toContain('/out.mp4')
    expect(a).toContain('yuv420p')
  })
  it('gives a single picture enough time to count as a Reel (at least 3 seconds)', () => {
    const a = slideshowArgs(['/a.png'], '/out.mp4', 1)
    const t = a[a.indexOf('-t') + 1]
    expect(Number(t)).toBeGreaterThanOrEqual(3)
  })
})

const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0
describe.skipIf(!hasFfmpeg)('makeSlideshow with real ffmpeg', () => {
  it('turns two pictures into a vertical mp4 and cleans up after itself', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'elo-slide-'))
    const png = (name: string, color: string) => {
      const p = join(dir, name)
      spawnSync('ffmpeg', ['-y', '-f', 'lavfi', '-i', `color=c=${color}:s=640x480`, '-frames:v', '1', p])
      return p
    }
    const a = png('a.png', 'red')
    const b = png('b.png', 'blue')
    const s = await makeSlideshow({
      ffmpeg: 'ffmpeg',
      images: [a, b],
      readImage: async (p) => ({ bytes: readFileSync(p), name: p.split('/').pop()!, type: 'image/png' }),
      fetchImpl: (async () => new Response('x')) as typeof fetch,
    })
    expect(existsSync(s.path)).toBe(true)
    expect(statSync(s.path).size).toBeGreaterThan(1000)
    s.cleanup()
    expect(existsSync(s.path)).toBe(false)
  }, 60_000)
})
