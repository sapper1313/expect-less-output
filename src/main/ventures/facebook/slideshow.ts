import { execFile } from 'child_process'
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { extname, join } from 'path'
import { promisify } from 'util'

const run = promisify(execFile)
const MAX_BYTES = 20 * 1024 * 1024
const EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif'])

/** ffmpeg arguments for a vertical (9:16) slideshow, one clip per picture. A Reel must last at least 3 seconds. */
export function slideshowArgs(inputs: string[], out: string, secondsEach: number): string[] {
  const each = Math.max(secondsEach, inputs.length === 1 ? 5 : 3)
  const args = ['-y']
  for (const i of inputs) args.push('-loop', '1', '-t', String(each), '-i', i)
  const parts = inputs.map((_, n) => `[${n}:v]scale=1080:1920:force_original_aspect_ratio=decrease,pad=1080:1920:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,fps=30,format=yuv420p[v${n}]`)
  const join_ = inputs.map((_, n) => `[v${n}]`).join('')
  args.push('-filter_complex', `${parts.join(';')};${join_}concat=n=${inputs.length}:v=1:a=0[out]`, '-map', '[out]', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-r', '30', '-movflags', '+faststart', out)
  return args
}

export interface SlideshowDeps {
  ffmpeg: string
  /** Web addresses and allowed Mac files. Up to 4. */
  images: string[]
  /** Reads a picture from this Mac. Throws when it is not allowed. */
  readImage: (path: string) => Promise<{ bytes: Uint8Array; name: string; type: string }>
  fetchImpl?: typeof fetch
  secondsEach?: number
}

/** Builds the video in a private temporary folder. The caller must call `cleanup` when it is done with the file. */
export async function makeSlideshow(d: SlideshowDeps): Promise<{ path: string; cleanup: () => void }> {
  const dir = mkdtempSync(join(tmpdir(), 'elo-slideshow-'))
  const cleanup = () => rmSync(dir, { recursive: true, force: true })
  try {
    const files: string[] = []
    let n = 0
    for (const src of d.images.slice(0, 4)) {
      let bytes: Uint8Array
      let ext: string
      if (/^https:\/\//i.test(src)) {
        const r = await (d.fetchImpl ?? fetch)(src, { redirect: 'error' })
        const type = r.headers.get('content-type') ?? ''
        if (!r.ok || !type.startsWith('image/')) throw new Error('A picture for the Reel could not be downloaded.')
        bytes = new Uint8Array(await r.arrayBuffer())
        ext = '.' + (type.split('/')[1] ?? 'jpg').replace('jpeg', 'jpg').replace(/[^a-z0-9].*$/, '')
      } else {
        const f = await d.readImage(src)
        bytes = f.bytes
        ext = extname(f.name).toLowerCase()
      }
      if (bytes.length > MAX_BYTES) throw new Error('A picture for the Reel is too large.')
      if (!EXT.has(ext)) ext = '.jpg'
      const file = join(dir, `in${n++}${ext}`)
      writeFileSync(file, bytes)
      files.push(file)
    }
    if (!files.length) throw new Error('A Reel needs at least one picture.')
    const out = join(dir, 'reel.mp4')
    await run(d.ffmpeg, slideshowArgs(files, out, d.secondsEach ?? 3), { timeout: 120_000, maxBuffer: 10 * 1024 * 1024 })
    if (statSync(out).size < 1000) throw new Error('The Reel video came out empty.')
    return { path: out, cleanup }
  } catch (e) {
    cleanup()
    throw e
  }
}
