import { statSync } from 'fs'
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

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

export interface InstagramDeps {
  graph: Pick<GraphClient, 'post' | 'get'> & Partial<Pick<GraphClient, 'uploadFile'>>
  /** Turns on Reels made from pictures. */
  reel?: { rupload: string; graphVersion: string; makeVideo: ReelDeps['makeVideo'] }
  /** The Instagram account id and the token of the Page it is linked to, for any brand that has one. */
  account: (brandId: number) => { igId: string; token: string }
  sleep?: (ms: number) => Promise<void>
}

/** Instagram photo and carousel posts. Instagram only takes pictures that already have a web address. */
export function instagramPublisher(d: InstagramDeps): Required<Pick<FbPublisher, 'publishInstagram'>> & Pick<FbPublisher, 'publishInstagramReel'> {
  const sleep = d.sleep ?? wait
  async function ready(id: string, token: string) {
    for (let i = 0; i < 10; i++) {
      const s = await d.graph.get<{ status_code?: string; status?: string }>(`/${id}`, { fields: 'status_code,status' }, token)
      if (s.status_code === 'FINISHED' || s.status_code === undefined) return
      if (s.status_code === 'ERROR' || s.status_code === 'EXPIRED') throw new AdapterError(`Instagram could not process the post: ${s.status ?? s.status_code}.`, 'permanent')
      await sleep(2000)
    }
    throw new AdapterError('Instagram is still processing the post. It will be tried again.', 'transient')
  }
  async function permalink(id: string, token: string): Promise<string> {
    try {
      const m = await d.graph.get<{ permalink?: string }>(`/${id}`, { fields: 'permalink' }, token)
      if (m.permalink) return m.permalink
    } catch {
      // The post is live. Only the address is missing.
    }
    return 'https://www.instagram.com/'
  }
  return {
    ...(d.reel && d.graph.uploadFile
      ? {
          async publishInstagramReel({ brandId, images, caption }: { brandId: number; images: string[]; caption: string }) {
            const { igId, token } = d.account(brandId)
            const video = await d.reel!.makeVideo(images)
            try {
              const created = await d.graph.post<{ id: string; uri?: string }>(`/${igId}/media`, { media_type: 'REELS', upload_type: 'resumable', caption }, token)
              await d.graph.uploadFile!({
                url: created.uri || `${d.reel!.rupload}/ig-api-upload/${d.reel!.graphVersion}/${created.id}`,
                token,
                filePath: video.path,
                fileSize: statSync(video.path).size,
              })
              await ready(created.id, token)
              const pub = await d.graph.post<{ id: string }>(`/${igId}/media_publish`, { creation_id: created.id }, token)
              return { postId: pub.id, url: await permalink(pub.id, token) }
            } finally {
              video.cleanup()
            }
          },
        }
      : {}),
    async publishInstagram({ brandId, images, caption }) {
      const pics = images.filter((i) => /^https:\/\//i.test(i)).slice(0, 10)
      if (!pics.length) throw new AdapterError('Instagram needs a picture that is already on the web (the Etsy picture). Try again after the next Etsy sync.', 'permanent')
      if (pics.length !== images.length) throw new AdapterError('Instagram cannot take pictures from this Mac, only web pictures.', 'permanent')
      const { igId, token } = d.account(brandId)
      let container: string
      if (pics.length === 1) {
        container = (await d.graph.post<{ id: string }>(`/${igId}/media`, { image_url: pics[0], caption }, token)).id
      } else {
        const kids: string[] = []
        for (const url of pics) kids.push((await d.graph.post<{ id: string }>(`/${igId}/media`, { image_url: url, is_carousel_item: true }, token)).id)
        for (const k of kids) await ready(k, token)
        container = (await d.graph.post<{ id: string }>(`/${igId}/media`, { media_type: 'CAROUSEL', children: kids.join(','), caption }, token)).id
      }
      await ready(container, token)
      const pub = await d.graph.post<{ id: string }>(`/${igId}/media_publish`, { creation_id: container }, token)
      return { postId: pub.id, url: await permalink(pub.id, token) }
    },
  }
}

export interface ReelDeps {
  graph: Pick<GraphClient, 'post' | 'uploadFile'>
  page: (brandId: number) => { pageId: string; token: string }
  rupload: string
  graphVersion: string
  /** Builds the slideshow video. The file is removed by `cleanup` once the Reel has been sent. */
  makeVideo: (images: string[]) => Promise<{ path: string; cleanup: () => void }>
}

/** A Reel made from listing pictures: start, upload, finish, the same steps the video Reels use, on its own. */
export function facebookReelPublisher(d: ReelDeps): Required<Pick<FbPublisher, 'publishReel'>> {
  return {
    async publishReel({ brandId, images, caption }) {
      const { pageId, token } = d.page(brandId)
      const video = await d.makeVideo(images)
      try {
        const start = await d.graph.post<{ video_id: string; upload_url?: string }>(`/${pageId}/video_reels`, { upload_phase: 'start' }, token)
        await d.graph.uploadFile({
          url: start.upload_url || `${d.rupload}/video-upload/${d.graphVersion}/${start.video_id}`,
          token,
          filePath: video.path,
          fileSize: statSync(video.path).size,
        })
        await d.graph.post(`/${pageId}/video_reels`, { video_id: start.video_id, upload_phase: 'finish', video_state: 'PUBLISHED', description: caption }, token)
        return { postId: start.video_id, url: `https://www.facebook.com/reel/${start.video_id}` }
      } finally {
        video.cleanup()
      }
    },
  }
}
