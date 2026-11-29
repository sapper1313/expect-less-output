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
