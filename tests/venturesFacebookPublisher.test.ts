import { describe, expect, it } from 'vitest'
import { facebookPublisher } from '../src/main/ventures/facebook/publisher'

function make(over: { readImage?: () => Promise<any> } = {}) {
  const calls: Array<{ kind: string; path: string; params: any; token?: string; file?: any }> = []
  const pub = facebookPublisher({
    graph: {
      post: (async (path: string, params: any, token?: string) => (calls.push({ kind: 'post', path, params, token }), { id: '1_2', post_id: '1_2' })) as any,
      postFile: (async (path: string, params: any, file: any, token?: string) => (calls.push({ kind: 'file', path, params, token, file }), { id: '9', post_id: '1_9' })) as any,
    },
    page: (brandId) => ({ pageId: `page${brandId}`, token: `tok${brandId}` }),
    readImage: over.readImage ?? (async () => ({ bytes: new Uint8Array([1, 2]), name: 'cover.jpg', type: 'image/jpeg' })),
  })
  return { pub, calls }
}

describe('facebookPublisher', () => {
  it('posts to the Page of whichever brand is asked for, with that Page token', async () => {
    const { pub, calls } = make()
    await pub.publishPhoto({ brandId: 7, image: 'https://i.etsystatic.com/a.jpg', caption: 'hi' })
    expect(calls[0]).toMatchObject({ kind: 'post', path: '/page7/photos', token: 'tok7', params: { url: 'https://i.etsystatic.com/a.jpg', caption: 'hi', published: true } })
  })
  it('uploads a local picture as a file and returns the post address', async () => {
    const { pub, calls } = make()
    const r = await pub.publishPhoto({ brandId: 2, image: '/Users/x/cover.jpg', caption: 'hi' })
    expect(calls[0]).toMatchObject({ kind: 'file', path: '/page2/photos', file: { field: 'source', name: 'cover.jpg' } })
    expect(r).toEqual({ postId: '1_9', url: 'https://www.facebook.com/1_9' })
  })
  it('falls back to a plain post when there is no picture', async () => {
    const { pub, calls } = make()
    await pub.publishPhoto({ brandId: 1, image: null, caption: 'hi' })
    expect(calls[0]).toMatchObject({ path: '/page1/feed', params: { message: 'hi' } })
  })
  it('turns an unreadable picture into a permanent error', async () => {
    const { pub } = make({ readImage: async () => { throw new Error('not allowed') } })
    await expect(pub.publishPhoto({ brandId: 1, image: '/etc/passwd', caption: 'x' })).rejects.toMatchObject({ kind: 'permanent' })
  })
  it('makes a carousel: each picture uploaded unpublished, then one post that attaches them all', async () => {
    const { pub, calls } = make()
    const r = await pub.publishPhoto({ brandId: 4, image: 'https://x/1.jpg', images: ['https://x/1.jpg', '/Users/x/2.jpg'], caption: 'hello' })
    expect(calls[0]).toMatchObject({ kind: 'post', path: '/page4/photos', params: { url: 'https://x/1.jpg', published: false, temporary: true } })
    expect(calls[1]).toMatchObject({ kind: 'file', path: '/page4/photos', params: { published: false, temporary: true } })
    expect(calls[2]).toMatchObject({ kind: 'post', path: '/page4/feed', token: 'tok4' })
    expect(calls[2].params.message).toBe('hello')
    expect(JSON.parse(calls[2].params['attached_media[0]'])).toEqual({ media_fbid: '1_2' })
    expect(JSON.parse(calls[2].params['attached_media[1]'])).toEqual({ media_fbid: '9' })
    expect(r.postId).toBe('1_2')
  })
})

import { facebookReelPublisher, instagramPublisher } from '../src/main/ventures/facebook/publisher'

function fake() {
  const calls: Array<{ kind: string; path: string; params?: any; token?: string }> = []
  let n = 0
  const graph = {
    post: (async (path: string, params: any, token?: string) => {
      calls.push({ kind: 'post', path, params, token })
      if (path.endsWith('/video_reels')) return params.upload_phase === 'start' ? { video_id: 'v1', upload_url: 'https://up/x' } : { success: true }
      if (path.endsWith('/media')) return { id: `c${++n}` }
      if (path.endsWith('/media_publish')) return { id: 'ig1' }
      return {}
    }) as any,
    get: (async (path: string) => {
      calls.push({ kind: 'get', path })
      return path.endsWith('permalink') || path.startsWith('/ig1') ? { permalink: 'https://www.instagram.com/p/abc/' } : { status_code: 'FINISHED' }
    }) as any,
    uploadFile: (async (o: any) => void calls.push({ kind: 'upload', path: o.url, token: o.token })) as any,
  }
  return { graph, calls }
}

describe('instagramPublisher', () => {
  const mk = (graph: any) =>
    instagramPublisher({ graph, account: () => ({ igId: 'ig9', token: 'tokI' }), sleep: async () => {} })
  it('posts one picture: container, wait until ready, publish, and returns the Instagram address', async () => {
    const { graph, calls } = fake()
    const r = await mk(graph).publishInstagram({ brandId: 1, images: ['https://x/a.jpg'], caption: 'hi' })
    expect(calls[0]).toMatchObject({ path: '/ig9/media', token: 'tokI', params: { image_url: 'https://x/a.jpg', caption: 'hi' } })
    expect(calls.some((c) => c.path === '/ig9/media_publish' && c.params.creation_id === 'c1')).toBe(true)
    expect(r.url).toBe('https://www.instagram.com/p/abc/')
  })
  it('posts a carousel: a child container per picture, then one parent', async () => {
    const { graph, calls } = fake()
    await mk(graph).publishInstagram({ brandId: 1, images: ['https://x/a.jpg', 'https://x/b.jpg'], caption: 'hi' })
    const media = calls.filter((c) => c.path === '/ig9/media')
    expect(media[0].params).toMatchObject({ image_url: 'https://x/a.jpg', is_carousel_item: true })
    expect(media[2].params).toMatchObject({ media_type: 'CAROUSEL', children: 'c1,c2', caption: 'hi' })
  })
  it('refuses pictures that are not web addresses, because Instagram cannot take files', async () => {
    const { graph } = fake()
    await expect(mk(graph).publishInstagram({ brandId: 1, images: ['/Users/x/a.jpg'], caption: 'hi' })).rejects.toMatchObject({ kind: 'permanent' })
    await expect(mk(graph).publishInstagram({ brandId: 1, images: [], caption: 'hi' })).rejects.toMatchObject({ kind: 'permanent' })
  })
  it('gives up with a clear message when Instagram reports an error on the container', async () => {
    const { graph } = fake()
    graph.get = (async () => ({ status_code: 'ERROR', status: 'bad image' })) as any
    await expect(mk(graph).publishInstagram({ brandId: 1, images: ['https://x/a.jpg'], caption: 'hi' })).rejects.toThrow(/bad image/)
  })
})

describe('facebookReelPublisher', () => {
  it('makes a video from the pictures, sends it to the Page as a Reel, and removes the video afterwards', async () => {
    const { graph, calls } = fake()
    let cleaned = 0
    const pub = facebookReelPublisher({
      graph,
      page: () => ({ pageId: 'pg1', token: 'tokP' }),
      rupload: 'https://rupload.test',
      graphVersion: 'v25.0',
      makeVideo: async () => ({ path: __filename, cleanup: () => void cleaned++ }),
    })
    const r = await pub.publishReel({ brandId: 1, images: ['https://x/a.jpg', 'https://x/b.jpg'], caption: 'words' })
    expect(calls[0]).toMatchObject({ path: '/pg1/video_reels', params: { upload_phase: 'start' } })
    expect(calls[1]).toMatchObject({ kind: 'upload', path: 'https://up/x', token: 'tokP' })
    expect(calls[2]).toMatchObject({ path: '/pg1/video_reels', params: { video_id: 'v1', upload_phase: 'finish', video_state: 'PUBLISHED', description: 'words' } })
    expect(cleaned).toBe(1)
    expect(r).toEqual({ postId: 'v1', url: 'https://www.facebook.com/reel/v1' })
  })
  it('removes the video even when the upload fails', async () => {
    const { graph } = fake()
    graph.uploadFile = (async () => { throw new Error('boom') }) as any
    let cleaned = 0
    const pub = facebookReelPublisher({ graph, page: () => ({ pageId: 'p', token: 't' }), rupload: 'r', graphVersion: 'v', makeVideo: async () => ({ path: __filename, cleanup: () => void cleaned++ }) })
    await expect(pub.publishReel({ brandId: 1, images: ['https://x/a.jpg'], caption: 'x' })).rejects.toThrow('boom')
    expect(cleaned).toBe(1)
  })
})

describe('Instagram Reels from pictures', () => {
  it('makes the video, uploads it to an Instagram container, waits, publishes, and removes the video', async () => {
    const { graph, calls } = fake()
    let cleaned = 0
    const pub = instagramPublisher({
      graph,
      account: () => ({ igId: 'ig9', token: 'tokI' }),
      sleep: async () => {},
      reel: { rupload: 'https://rupload.test', graphVersion: 'v25.0', makeVideo: async () => ({ path: __filename, cleanup: () => void cleaned++ }) },
    })
    const r = await (pub as any).publishInstagramReel({ brandId: 1, images: ['https://x/a.jpg', '/Users/x/b.jpg'], caption: 'words' })
    expect(calls[0]).toMatchObject({ path: '/ig9/media', token: 'tokI', params: { media_type: 'REELS', upload_type: 'resumable', caption: 'words' } })
    expect(calls.some((c) => c.kind === 'upload' && c.path.includes('/ig-api-upload/v25.0/c1'))).toBe(true)
    expect(calls.some((c) => c.path === '/ig9/media_publish' && c.params.creation_id === 'c1')).toBe(true)
    expect(cleaned).toBe(1)
    expect(r.url).toBe('https://www.instagram.com/p/abc/')
  })
  it('removes the video even when the upload fails', async () => {
    const { graph } = fake()
    graph.uploadFile = (async () => { throw new Error('boom') }) as any
    let cleaned = 0
    const pub = instagramPublisher({ graph, account: () => ({ igId: 'i', token: 't' }), sleep: async () => {}, reel: { rupload: 'r', graphVersion: 'v', makeVideo: async () => ({ path: __filename, cleanup: () => void cleaned++ }) } })
    await expect((pub as any).publishInstagramReel({ brandId: 1, images: ['https://x/a.jpg'], caption: 'x' })).rejects.toThrow('boom')
    expect(cleaned).toBe(1)
  })
})
