import { AdapterError } from '../../adapters/types'
import type { GraphClient } from '../../meta/graph'
import type { FbPublisher } from './poster'

export interface PublisherDeps {
  graph: Pick<GraphClient, 'post' | 'postFile'>
  /** The Facebook Page id and its token for any brand that has a Page connected. Throws a plain AdapterError when it has none. */
  page: (brandId: number) => { pageId: string; token: string }
  /** Reads a picture that was allowed when the draft was made. Throws if the path is not allowed. */
  readImage: (path: string) => Promise<{ bytes: Uint8Array; name: string; type: string }>
}

/** Photo posts on a Page, through the same Graph client and Page tokens the Reels adapter uses. */
export function facebookPublisher(d: PublisherDeps): FbPublisher {
  return {
    async publishPhoto({ brandId, image, images, caption }) {
      const { pageId, token } = d.page(brandId)
      let res: { id?: string; post_id?: string }
      const many = (images ?? []).slice(0, 4)
      if (many.length > 1) {
        // A carousel: every picture goes up unpublished, then one post attaches them all.
        const ids: string[] = []
        for (const src of many) {
          const up = /^https:\/\//i.test(src)
            ? await d.graph.post(`/${pageId}/photos`, { url: src, published: false, temporary: true }, token)
            : await d.graph.postFile(`/${pageId}/photos`, { published: false, temporary: true }, { field: 'source', ...(await readOrFail(d, src)) }, token)
          if (!up?.id) throw new AdapterError('Facebook did not accept a picture of the carousel.', 'transient')
          ids.push(String(up.id))
        }
        const params: Record<string, string> = { message: caption }
        ids.forEach((id, i) => (params[`attached_media[${i}]`] = JSON.stringify({ media_fbid: id })))
        res = await d.graph.post(`/${pageId}/feed`, params, token)
      } else if (image && /^https:\/\//i.test(image)) {
        res = await d.graph.post(`/${pageId}/photos`, { url: image, caption, published: true }, token)
      } else if (image) {
        const f = await readOrFail(d, image)
        res = await d.graph.postFile(`/${pageId}/photos`, { caption, published: true }, { field: 'source', ...f }, token)
      } else {
        // No picture to send: a plain post. Facebook shows the preview of the link in the caption.
        res = await d.graph.post(`/${pageId}/feed`, { message: caption }, token)
      }
      const postId = String(res.post_id ?? res.id ?? '')
      if (!postId) throw new AdapterError('Facebook did not return a post id.', 'transient')
      return { postId, url: `https://www.facebook.com/${postId}` }
    },
  }
}

async function readOrFail(d: PublisherDeps, path: string) {
  return d.readImage(path).catch((e: unknown) => {
    throw new AdapterError(e instanceof Error ? e.message : 'The picture could not be read.', 'permanent')
  })
}
