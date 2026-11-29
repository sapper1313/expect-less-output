import { useState } from 'react'
import { COPY } from '@shared/copy'
import type { Api } from '@shared/api'
import type { FbPostRow } from '@shared/venturesFacebook'
import { Button, Check, Input, Select, Textarea, useBusy } from '../ui'
import type { FbShopKind } from '@shared/venturesFacebook'
import { Card, LinkOut, Note, when } from './kit'
import { useFetch } from './useVentures'
import { sortPosts, type SortDir, type SortKey } from './sortPosts'

export type FacebookApi = Api['ventureFacebook']
const T = COPY.ventures.facebook

function PostRow({ r, fb, onChange }: { r: FbPostRow; fb: FacebookApi; onChange: () => void }) {
  const [busy, run] = useBusy()
  const [text, setText] = useState(r.caption)
  const [edit, setEdit] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const act = (fn: () => Promise<unknown>) =>
    run(async () => {
      try {
        setErr(null)
        await fn()
        onChange()
      } catch (e) {
        setErr(String((e as Error).message ?? e))
      }
    })
  return (
    <li className="space-y-2 py-3 text-[13px]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <b>{r.listingTitle}</b> <span className="text-muted">to {r.platform === 'instagram' ? 'Instagram of ' : ''}{r.brandName}{r.pageName ? ` (${r.pageName})` : ''}{r.postKind === 'photo_link' ? '' : `, ${r.postKind === 'carousel' ? `swipe post, ${r.images.length} pictures` : r.postKind === 'reel' ? 'Reel from pictures' : r.postKind}`}</span>
        </div>
        <span className="rounded-full border border-line px-3 py-0.5 text-[12px]">{T.status[r.status]}</span>
      </div>
      {r.blockReason && <p className="text-bad">{r.blockReason}</p>}
      {r.warnings.map((w) => (
        <p key={w} className="text-warn">{w}</p>
      ))}
      {r.lastError && <p className="text-bad">{r.lastError}</p>}
      {edit ? (
        <Textarea rows={8} value={text} onChange={(e) => setText(e.target.value)} />
      ) : (
        <p className="whitespace-pre-wrap rounded-md bg-bg p-2 text-muted">{r.caption}</p>
      )}
      {err && <p className="text-bad">{err}</p>}
      <div className="flex flex-wrap items-center gap-2">
        {r.status === 'needs_review' && (
          <>
            <Button variant="primary" disabled={busy} onClick={() => act(() => fb.approve(r.id, edit ? text : undefined))}>Approve</Button>
            <Button disabled={busy} onClick={() => setEdit(!edit)}>{edit ? 'Stop editing' : 'Edit words'}</Button>
          </>
        )}
        {(r.status === 'needs_review' || r.status === 'queued') && (
          <Button variant="danger" disabled={busy} onClick={() => act(() => fb.skip(r.id))}>Skip</Button>
        )}
        {(r.status === 'failed' || r.status === 'skipped') && (
          <Button disabled={busy} onClick={() => act(() => fb.retry(r.id))}>Put back in review</Button>
        )}
        {r.fbPostUrl && <LinkOut href={r.fbPostUrl}>Open on Facebook</LinkOut>}
        {r.postedAt && <span className="text-muted">{when(r.postedAt)}</span>}
      </div>
    </li>
  )
}

/** A post about the shop (roundup, sale, countdown, tip). Any Pages can be ticked. */
function NewShopPost({ fb, listings, onMade }: { fb: FacebookApi; listings?: () => Promise<Array<{ id: string; title: string; state: string }>>; onMade: () => void }) {
  const { data: pages } = useFetch(() => fb.pages(), [])
  const { data: all } = useFetch(() => (listings ? listings() : Promise.resolve([])), [])
  const [kind, setKind] = useState<FbShopKind>('roundup')
  const [brands, setBrands] = useState<number[]>([])
  const [picked, setPicked] = useState<string[]>([])
  const [caption, setCaption] = useState('')
  const [link, setLink] = useState(true)
  const [instagram, setInstagram] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, run] = useBusy()
  const live = (all ?? []).filter((l) => l.state === 'active')
  const pickKind = (k: FbShopKind) => {
    setKind(k)
    setLink(k === 'roundup' || k === 'sale')
  }
  return (
    <Card title={T.shopTitle}>
      <p className="mb-3 text-[12px] text-muted">{T.shopHelp}</p>
      <Select value={kind} onChange={(e) => pickKind(e.target.value as FbShopKind)}>
        {(Object.keys(T.kinds) as FbShopKind[]).map((k) => (
          <option key={k} value={k}>{T.kinds[k]}</option>
        ))}
      </Select>
      <div className="mt-3 space-y-1">
        {pages?.map((p) => (
          <div key={p.brandId}>
            <Check checked={brands.includes(p.brandId)} onChange={(v) => setBrands(v ? [...brands, p.brandId] : brands.filter((x) => x !== p.brandId))}>
              {p.brandName}{p.pageName ? ` (${p.pageName})` : ''}
            </Check>
          </div>
        ))}
      </div>
      {kind === 'roundup' && (
        <div className="mt-3">
          <h3 className="mb-1 text-[13px] font-semibold">{T.pickListings}</h3>
          <div className="max-h-48 space-y-1 overflow-y-auto rounded-md border border-line p-2">
            {live.map((l) => (
              <div key={l.id}>
                <Check checked={picked.includes(l.id)} disabled={!picked.includes(l.id) && picked.length >= 5} onChange={(v) => setPicked(v ? [...picked, l.id] : picked.filter((x) => x !== l.id))}>
                  {l.title}
                </Check>
              </div>
            ))}
          </div>
        </div>
      )}
      <label className="mt-3 block text-[13px]">
        {T.words}
        <Textarea rows={5} value={caption} placeholder={kind === 'roundup' ? T.wordsRoundupHint : ''} onChange={(e) => setCaption(e.target.value)} />
      </label>
      <div className="mt-2 space-y-1">
        <div><Check checked={link} onChange={setLink}>{T.includeLink}</Check></div>
        <div><Check checked={instagram} onChange={setInstagram}>{T.instagramLabel}</Check></div>
      </div>
      {msg && <p className="mt-2 text-[13px]">{msg}</p>}
      <div className="mt-3">
        <Button
          variant="primary"
          disabled={busy || brands.length === 0}
          onClick={() =>
            run(async () => {
              try {
                const made = await fb.createShopPost({ kind, brandIds: brands, caption: caption.trim() || undefined, listingIds: kind === 'roundup' ? picked : undefined, includeLink: link, instagram })
                setMsg(`Added ${made.length}. Approve it in the list below.`)
                setCaption('')
                setPicked([])
                onMade()
              } catch (e) {
                setMsg(String((e as Error).message ?? e))
              }
            })
          }
        >
          {T.shopButton}
        </Button>
      </div>
    </Card>
  )
}

/** The Facebook page of ELS Ventures: the switches, and every post waiting or done. */
export function FacebookPage({ fb, listings }: { fb: FacebookApi; listings?: () => Promise<Array<{ id: string; title: string; state: string }>> }) {
  const { data: s, reload: reloadS } = useFetch(() => fb.settings(), [])
  const { data: pages } = useFetch(() => fb.pages(), [])
  const { data: rows, reload: reloadRows } = useFetch(() => fb.list(), [])
  const [busy, run] = useBusy()
  const [sort, setSort] = useState<{ key: SortKey; dir: SortDir }>({ key: 'added', dir: 'desc' })
  if (!s) return <Note>Loading.</Note>
  const save = (patch: Parameters<FacebookApi['setSettings']>[0]) => run(async () => { await fb.setSettings(patch); reloadS() })
  const num = (v: string, min: number, max: number, fallback: number) => {
    const n = Math.round(Number(v))
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback
  }
  return (
    <div className="space-y-4">
      <Card title={T.title}>
        <p className="mb-3 text-[13px] text-muted">{T.intro}</p>
        <div className="space-y-2">
          <div><Check checked={s.enabled} disabled={busy} onChange={(v) => save({ enabled: v })}>{T.switchLabel}</Check></div>
          <div><Check checked={s.dryRun} disabled={busy} onChange={(v) => save({ dryRun: v })}>{T.dryRunLabel}</Check></div>
          <div><Check checked={s.reviewFirst} disabled={busy} onChange={(v) => save({ reviewFirst: v })}>{T.reviewLabel}</Check></div>
          <div><Check checked={s.autoSuggest} disabled={busy} onChange={(v) => save({ autoSuggest: v })}>{T.autoSuggestLabel}</Check></div>
          <div><Check checked={s.linkBudgetMode === 'on'} disabled={busy} onChange={(v) => save({ linkBudgetMode: v ? 'on' : 'off' })}>{T.linkBudgetLabel}</Check></div>
          <div><Check checked={s.autoCountdowns} disabled={busy} onChange={(v) => save({ autoCountdowns: v })}>{T.autoCountdownLabel}</Check></div>
        </div>
        <h3 className="mb-1 mt-4 text-[13px] font-semibold">{T.defaultPages}</h3>
        {pages && pages.length === 0 && <p className="text-[13px] text-muted">{T.noPages}</p>}
        <div className="space-y-1">
          {pages?.map((p) => (
            <div key={p.brandId}>
              <Check
                checked={s.defaultBrandIds.includes(p.brandId)}
                disabled={busy}
                onChange={(v) => save({ defaultBrandIds: v ? [...s.defaultBrandIds, p.brandId] : s.defaultBrandIds.filter((x) => x !== p.brandId) })}
              >
                {p.brandName}{p.pageName ? ` (${p.pageName})` : ''}{p.mode !== 'live' ? ', practice only' : ''}
              </Check>
            </div>
          ))}
        </div>
        <div className="mt-4 grid gap-3 md:grid-cols-3">
          <label className="text-[13px]">{T.perDay}
            <Input type="number" defaultValue={s.maxPostsPerDay} onBlur={(e) => save({ maxPostsPerDay: num(e.target.value, 1, 3, s.maxPostsPerDay) })} />
          </label>
          <label className="text-[13px]">{T.hoursBetween}
            <Input type="number" defaultValue={s.minHoursBetween} onBlur={(e) => save({ minHoursBetween: num(e.target.value, 0, 24, s.minHoursBetween) })} />
          </label>
          {s.linkBudgetMode === 'on' && (
            <label className="text-[13px]">{T.linkBudgetCount}
              <Input type="number" defaultValue={s.monthlyLinkBudget} onBlur={(e) => save({ monthlyLinkBudget: num(e.target.value, 0, 100, s.monthlyLinkBudget) })} />
            </label>
          )}
          <label className="text-[13px]">{T.shopName}
            <Input defaultValue={s.shopSubdomain} onBlur={(e) => /^[a-z0-9-]{2,40}$/i.test(e.target.value.trim()) && save({ shopSubdomain: e.target.value.trim().toLowerCase() })} />
          </label>
        </div>
        <div className="mt-3 grid gap-3 md:grid-cols-3">
          <label className="text-[13px]">{T.windowStart}
            <Input type="number" defaultValue={s.windowStartHour} onBlur={(e) => save({ windowStartHour: num(e.target.value, 0, 23, s.windowStartHour) })} />
          </label>
          <label className="text-[13px]">{T.windowEnd}
            <Input type="number" defaultValue={s.windowEndHour} onBlur={(e) => save({ windowEndHour: num(e.target.value, 1, 24, s.windowEndHour) })} />
          </label>
        </div>
        <div className="mt-3">
          <Button disabled={busy} onClick={() => run(async () => { await fb.runNow(); reloadRows() })}>Check for posts that are due now</Button>
        </div>
      </Card>
      <NewShopPost fb={fb} listings={listings} onMade={reloadRows} />
      <Card title={T.queueTitle}>
        {rows && rows.length === 0 && <p className="text-[13px] text-muted">{T.emptyQueue}</p>}
        {rows && rows.length > 1 && (
          <div className="mb-2 flex flex-wrap items-center gap-2 text-[12px]" role="group" aria-label="Sort posts">
            <span className="text-muted">Sort by</span>
            {(
              [
                ['listing', 'Listing'],
                ['page', 'Page'],
                ['status', 'Status'],
                ['added', 'Added'],
                ['posted', 'Posted'],
              ] as Array<[SortKey, string]>
            ).map(([key, label]) => {
              const on = sort.key === key
              return (
                <button
                  key={key}
                  aria-sort={on ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
                  onClick={() => setSort({ key, dir: on && sort.dir === 'asc' ? 'desc' : 'asc' })}
                  className={`rounded-full border px-3 py-1 font-semibold ${on ? 'border-accent text-accent' : 'border-line text-muted'}`}
                >
                  {label}
                  {on ? (sort.dir === 'asc' ? ' ▲' : ' ▼') : ''}
                </button>
              )
            })}
          </div>
        )}
        <ul className="divide-y divide-line">
          {rows && sortPosts(rows, sort.key, sort.dir).map((r) => <PostRow key={r.id} r={r} fb={fb} onChange={reloadRows} />)}
        </ul>
      </Card>
    </div>
  )
}

/** On one listing: tick any Page, then it goes to the review list. */
export function ShareOnFacebook({ fb, listingId }: { fb: FacebookApi; listingId: string }) {
  const { data: pages } = useFetch(() => fb.pages(), [])
  const { data: rows, reload } = useFetch(() => fb.forListing(listingId), [listingId])
  const [picked, setPicked] = useState<number[]>([])
  const [busy, run] = useBusy()
  const [carousel, setCarousel] = useState(false)
  const [instagram, setInstagram] = useState(false)
  const [reel, setReel] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const used = new Set((rows ?? []).filter((r) => r.platform === 'facebook' && r.postKind !== 'reel' && ['needs_review', 'queued', 'posted'].includes(r.status)).map((r) => r.brandId))
  return (
    <Card title={T.shareTitle}>
      <p className="mb-2 text-[12px] text-muted">{T.shareHelp}</p>
      {pages && pages.length === 0 && <p className="text-[13px] text-muted">{T.noPages}</p>}
      <div className="space-y-1">
        {pages?.map((p) => (
          <div key={p.brandId}>
            <Check
              checked={picked.includes(p.brandId) || (used.has(p.brandId) && !instagram && !reel)}
              disabled={busy || (used.has(p.brandId) && !instagram && !reel)}
              onChange={(v) => setPicked(v ? [...picked, p.brandId] : picked.filter((x) => x !== p.brandId))}
            >
              {p.brandName}{p.pageName ? ` (${p.pageName})` : ''}{used.has(p.brandId) ? ', Facebook post already added' : ''}
            </Check>
          </div>
        ))}
      </div>
      <div className="mt-2 space-y-1">
        <div><Check checked={carousel} onChange={setCarousel}>{T.carouselLabel}</Check></div>
        <div><Check checked={instagram} onChange={setInstagram}>{T.instagramLabel}</Check></div>
        <div><Check checked={reel} onChange={setReel}>{T.reelLabel}</Check></div>
      </div>
      {msg && <p className="mt-2 text-[13px]">{msg}</p>}
      <div className="mt-3">
        <Button
          variant="primary"
          disabled={busy || picked.length === 0}
          onClick={() =>
            run(async () => {
              try {
                const made = await fb.share(listingId, picked, { carousel, instagram, reel })
                setMsg(made.length ? `Added ${made.length}. Open the Facebook tab to approve.` : 'Nothing was added. It may already be on that Page.')
                setPicked([])
                reload()
              } catch (e) {
                setMsg(String((e as Error).message ?? e))
              }
            })
          }
        >
          {T.shareButton}
        </Button>
      </div>
      {rows && rows.length > 0 && (
        <ul className="mt-3 divide-y divide-line text-[13px]">
          {rows.map((r) => (
            <li key={r.id} className="flex justify-between py-1.5">
              <span>{r.platform === 'instagram' ? 'Instagram of ' : ''}{r.brandName}{r.postKind === 'reel' ? ' (Reel)' : ''}</span>
              <span className="text-muted">{T.status[r.status]}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}
