// New post (the content calendar spec, "composer"): drop photos and videos, put them in order, pick the accounts and
// what each says, then Post. A Dialog shaped like the Share sheet; a bottom sheet on phones. Files upload while the
// creator writes, a few at a time; carousel photos are cropped to the shape at Post time, and a Facebook frame cover is
// cut from the video to a JPEG then.
import { Link, useRouter } from '@tanstack/react-router'
import { useEffect, useMemo, useReducer, useRef, useState, type DragEvent, type KeyboardEvent, type PointerEvent } from 'react'
import { GlendyMark } from '#/components/glendy-mark'
import { ERROR_MESSAGE, targetName } from '#/components/publish'
import { Dialog } from '#/components/sheet'
import { Button, buttonClass } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import type { I18n, PlainKey } from '#/i18n/translate'
import { defaultScheduleAt, type Day } from '#/lib/calendar'
import { isRtl, rowStep } from '#/lib/direction'
import { clock } from '#/lib/format'
import { MEDIA_TYPES, type MediaContentType, type PublishError } from '#/lib/publish'
import { publishPost } from '#/server/publish/functions'
import type { PostDetail } from '#/server/publish/posts'
import {
  SHAPES,
  UPLOAD_ERROR,
  choicesFor,
  composerReducer,
  coverAsJpeg,
  cropOf,
  emptyComposer,
  fromPost,
  hasShape,
  mediaFacts,
  parseSchedule,
  pickOnly,
  postTargets,
  type ComposerAction,
  type ComposerState,
  type Item,
} from './composer-state'
import { CoverStep } from './cover-step'
import { PostForm, postLabel, useShareTargets } from './post-form'
import { PostProgress, type PostStep } from './post-progress'
import { cropTo, frameJpeg, isPhoto, isVideo, jpegName, readVideo, toJpeg, uploadBlob } from './upload'

/** Files uploading at once: enough to keep the connection busy, few enough to leave room for the rest of the page. */
const POOL = 3
const ACCEPT = 'image/*,video/mp4,video/quicktime'

/** Uploads picked files a few at a time; removing a file or closing the dialog stops its upload. */
function useUploads(brandId: string, dispatch: (action: ComposerAction) => void) {
  const queue = useRef<Item[]>([])
  const running = useRef(0)
  const aborts = useRef(new Map<string, AbortController>())
  const urls = useRef(new Set<string>())

  useEffect(() => {
    const [all, made] = [aborts.current, urls.current]
    return () => {
      all.forEach((a) => a.abort())
      made.forEach((url) => URL.revokeObjectURL(url))
    }
  }, [])

  const objectUrl = (blob: Blob) => {
    const url = URL.createObjectURL(blob)
    urls.current.add(url)
    return url
  }

  async function upload(item: Item, signal: AbortSignal) {
    const file = item.file!
    try {
      if (file.size > MEDIA_TYPES.video.maxBytes) return dispatch({ type: 'failed', key: item.key, failed: 'too_large' })
      const read =
        item.kind === 'image'
          ? await toJpeg(file).then(({ blob, width, height }) => ({ blob, poster: null, previewUrl: objectUrl(blob), meta: { fileName: jpegName(file.name), contentType: 'image/jpeg' as const, durationMs: null, width, height } }))
          : await readVideo(file).then(({ poster, ...size }) => ({ blob: file, poster, previewUrl: poster && objectUrl(poster), meta: { fileName: file.name, contentType: file.type as MediaContentType, ...size } }))
      signal.throwIfAborted()
      const { blob, meta } = read
      dispatch({ type: 'read', key: item.key, previewUrl: read.previewUrl, facts: { kind: item.kind, sizeBytes: blob.size, durationMs: meta.durationMs, width: meta.width, height: meta.height } })
      if (blob.size > MEDIA_TYPES[item.kind].maxBytes) return dispatch({ type: 'failed', key: item.key, failed: 'too_large' })
      const mediaId = await uploadBlob(brandId, blob, meta, signal, (progress) => dispatch({ type: 'progress', key: item.key, progress }))
      if (read.poster) await fetch(`/api/media/${mediaId}/poster`, { method: 'PUT', body: read.poster, signal }).catch(() => {})
      dispatch({ type: 'uploaded', key: item.key, mediaId })
    } catch {
      if (!signal.aborted) dispatch({ type: 'failed', key: item.key, failed: 'upload' })
    }
  }

  function pump() {
    while (running.current < POOL && queue.current.length) {
      const item = queue.current.shift()!
      const abort = new AbortController()
      aborts.current.set(item.key, abort)
      running.current++
      void upload(item, abort.signal).finally(() => {
        running.current--
        aborts.current.delete(item.key)
        pump()
      })
    }
  }

  return {
    /** Adds the photos and videos among `files`; says how many it couldn't take. */
    add(files: File[]) {
      const items = files
        .filter((file) => isPhoto(file) || isVideo(file))
        .map((file): Item => ({ key: crypto.randomUUID(), kind: isPhoto(file) ? 'image' : 'video', file, previewUrl: null, facts: null, progress: 0, mediaId: null, failed: null, crops: {} }))
      dispatch({ type: 'add', items })
      queue.current.push(...items)
      pump()
      return files.length - items.length
    },
    remove(item: Item) {
      queue.current = queue.current.filter((i) => i.key !== item.key)
      aborts.current.get(item.key)?.abort()
      if (item.previewUrl && urls.current.delete(item.previewUrl)) URL.revokeObjectURL(item.previewUrl)
      dispatch({ type: 'remove', key: item.key })
    },
  }
}

/** "carousel · 4 photos, 2 videos", "video · 0:48", "photo". */
function kindLabel(t: I18n['t'], items: Item[]) {
  const videos = items.filter((i) => i.kind === 'video')
  if (items.length === 1) {
    if (!videos.length) return ['▢', t('publishing.composerKindPhoto')]
    const ms = videos[0].facts?.durationMs
    return ['▶', ms ? t('publishing.composerKindVideoLength', { length: clock(ms) }) : t('publishing.composerKindVideo')]
  }
  const photos = items.length - videos.length
  const files = [photos && t('publishing.composerPhotoCount', { count: photos }), videos.length && t('publishing.composerVideoCount', { count: videos.length })]
  return ['❐', t('publishing.composerKindCarousel', { files: files.filter(Boolean).join(', ') })]
}

function FileInput({ label, onFiles }: { label: string; onFiles: (files: File[]) => void }) {
  return (
    <input
      type="file"
      multiple
      accept={ACCEPT}
      aria-label={label}
      className="sr-only"
      onChange={(e) => {
        onFiles([...(e.target.files ?? [])])
        e.target.value = ''
      }}
    />
  )
}

/** The files: a drop zone until there are some, then the post's kind, the shape switch, + to add more, and the tiles
 *  in order. A tile drags (or moves with the arrow keys) to reorder, and its × removes it. */
function MediaStrip({ state, dispatch, onFiles, onRemove }: { state: ComposerState; dispatch: (a: ComposerAction) => void; onFiles: (files: File[]) => void; onRemove: (item: Item) => void }) {
  const { t, rich } = useI18n()
  const [over, setOver] = useState(false)
  const drag = useRef<{ key: string; pointerId: number; startX: number; from: number; mids: number[]; dir: 1 | -1; active: boolean } | null>(null)
  const [dragging, setDragging] = useState<{ key: string; dx: number; dir: 1 | -1; target: number } | null>(null)
  const tiles = useRef(new Map<string, HTMLLIElement>())
  const drop = {
    onDragOver: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes('Files')) return
      e.preventDefault()
      setOver(true)
    },
    onDragLeave: () => setOver(false),
    onDrop: (e: DragEvent) => {
      e.preventDefault()
      setOver(false)
      onFiles([...e.dataTransfer.files])
    },
  }

  if (state.items.length === 0) {
    return (
      <label
        {...drop}
        className={`mt-5 flex cursor-pointer flex-col items-center rounded-3xl border-2 border-dashed px-6 py-12 text-center transition-colors has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-brand-500 ${
          over ? 'border-brand-500 bg-brand-50/60' : 'border-zinc-300 hover:border-zinc-400 hover:bg-zinc-50'
        }`}
      >
        <FileInput label={t('publishing.composerDropInput')} onFiles={onFiles} />
        <GlendyMark size={48} mood={over ? 'happy' : 'idle'} />
        <span className="mt-3 text-sm font-medium text-zinc-900">
          {rich('publishing.composerDrop', { browse: (words) => <span className="text-brand-700">{words}</span> })}
        </span>
      </label>
    )
  }

  const [icon, label] = kindLabel(t, state.items)
  const targetAt = (d: NonNullable<typeof drag.current>, x: number) => d.mids.filter((m, j) => j !== d.from && m < d.dir * x).length
  const from = dragging ? state.items.findIndex((i) => i.key === dragging.key) : -1
  // While one tile is dragged, the tiles it passes make room.
  const shift = (i: number) => (!dragging ? 0 : from < dragging.target && i > from && i <= dragging.target ? -1 : from > dragging.target && i >= dragging.target && i < from ? 1 : 0)

  function down(e: PointerEvent<HTMLButtonElement>, key: string, at: number) {
    if (e.button !== 0) return
    // Along the row, so a right-to-left one counts from its right.
    const dir = isRtl(e.currentTarget) ? -1 : 1
    const mids = state.items.map((i) => {
      const r = tiles.current.get(i.key)!.getBoundingClientRect()
      return dir * (r.left + r.width / 2)
    })
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { key, pointerId: e.pointerId, startX: e.clientX, from: at, mids, dir, active: false }
  }
  function move(e: PointerEvent<HTMLButtonElement>) {
    const d = drag.current
    if (!d || e.pointerId !== d.pointerId || (!d.active && Math.abs(e.clientX - d.startX) < 4)) return
    d.active = true
    setDragging({ key: d.key, dx: e.clientX - d.startX, dir: d.dir, target: targetAt(d, e.clientX) })
  }
  function up(e: PointerEvent<HTMLButtonElement>) {
    const d = drag.current
    drag.current = null
    setDragging(null)
    if (d?.active && e.type === 'pointerup') dispatch({ type: 'move', key: d.key, to: targetAt(d, e.clientX) })
  }
  function keys(e: KeyboardEvent<Element>, key: string, at: number) {
    const by = rowStep(e.key, e.currentTarget)
    if (!by) return
    e.preventDefault()
    dispatch({ type: 'move', key, to: at + by })
  }

  return (
    <div {...drop} className={`mt-4 rounded-3xl ${over ? 'ring-2 ring-brand-500' : ''}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex h-7 items-center gap-1.5 rounded-full bg-brand-50 pe-3 ps-2.5 text-[13px] font-semibold whitespace-nowrap text-brand-700">
          <span aria-hidden>{icon}</span>
          {label}
        </span>
        <span className="flex-1" />
        {hasShape(state.items) && (
          <div role="radiogroup" aria-label={t('publishing.composerShape')} className="inline-flex gap-0.5 rounded-full bg-zinc-100 p-0.5">
            {SHAPES.map((shape) => (
              <button
                key={shape}
                type="button"
                role="radio"
                aria-checked={state.shape === shape}
                onClick={() => dispatch({ type: 'shape', shape })}
                className="h-8 cursor-pointer rounded-full px-3 text-xs font-medium text-zinc-600 focus-visible:outline-2 focus-visible:outline-brand-500 aria-checked:bg-white aria-checked:text-zinc-900 aria-checked:shadow-sm"
              >
                {shape}
              </button>
            ))}
          </div>
        )}
        <label className={`${buttonClass('secondary', 'sm')} size-11 cursor-pointer px-0 text-lg sm:size-9 has-focus-visible:outline-2 has-focus-visible:outline-brand-500`}>
          <FileInput label={t('publishing.composerAddFiles')} onFiles={onFiles} />
          <span aria-hidden>+</span>
        </label>
      </div>
      <ol aria-label={t('publishing.composerFilesReorder')} className="mt-3 flex gap-2 overflow-x-auto px-0.5 pt-2 pb-1">
        {state.items.map((item, i) => {
          const crop = cropOf(state, item)
          const lifted = dragging?.key === item.key
          const dx = lifted ? dragging.dx : shift(i) * 68 * (dragging?.dir ?? 1)
          const uploading = item.mediaId === null && item.failed === null
          return (
            <li
              key={item.key}
              ref={(el) => void (el ? tiles.current.set(item.key, el) : tiles.current.delete(item.key))}
              className={`relative shrink-0 ${lifted ? 'z-10' : 'motion-safe:transition-transform'}`}
              style={{ transform: dx ? `translateX(${dx}px)` : undefined }}
            >
              <button
                type="button"
                aria-label={t(item.kind === 'video' ? 'publishing.composerFileVideo' : 'publishing.composerFilePhoto', { number: i + 1 })}
                aria-roledescription={t('publishing.composerSortable')}
                title={item.failed ? t(UPLOAD_ERROR[item.failed]) : undefined}
                onPointerDown={(e) => down(e, item.key, i)}
                onPointerMove={move}
                onPointerUp={up}
                onPointerCancel={up}
                onKeyDown={(e) => keys(e, item.key, i)}
                className={`relative block w-15 cursor-grab touch-none overflow-hidden rounded-xl bg-zinc-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 active:cursor-grabbing ${
                  crop === '1:1' ? 'h-15' : 'h-[75px]'
                } ${item.failed ? 'ring-2 ring-red-500' : ''} ${lifted ? 'shadow-lg' : ''}`}
              >
                {item.previewUrl ? (
                  <img src={item.previewUrl} alt="" draggable={false} className="size-full object-cover" />
                ) : (
                  <span className={`block size-full ${item.kind === 'video' ? 'bg-zinc-700' : 'bg-brand-100'} ${uploading ? 'motion-safe:animate-pulse' : ''}`} />
                )}
                {item.kind === 'video' && item.facts?.durationMs && (
                  <span className="absolute bottom-1 start-1 rounded-full bg-zinc-900/75 px-1.5 text-[11px] font-semibold text-white">{clock(item.facts.durationMs)}</span>
                )}
                {uploading && (
                  <span role="progressbar" aria-label={t('publishing.composerUploadingFile', { number: i + 1 })} aria-valuenow={Math.round(item.progress * 100)} className="absolute inset-x-1.5 bottom-1.5 h-1 overflow-hidden rounded-full bg-white/70">
                    <span className="block h-full rounded-full bg-brand-600 transition-[width]" style={{ width: `${Math.round(item.progress * 100)}%` }} />
                  </span>
                )}
                {item.failed && <span className="absolute inset-0 flex items-center justify-center bg-red-50/80 text-lg font-semibold text-red-700">!</span>}
              </button>
              <button
                type="button"
                aria-label={t('publishing.composerRemoveFile', { number: i + 1 })}
                onClick={() => onRemove(item)}
                className="absolute -top-1.5 -end-1.5 flex size-6 cursor-pointer items-center justify-center rounded-full bg-white text-sm text-zinc-600 shadow ring-1 ring-zinc-200 hover:bg-zinc-100 focus-visible:outline-2 focus-visible:outline-brand-500"
              >
                ×
              </button>
            </li>
          )
        })}
      </ol>
    </div>
  )
}

const COMPOSE_ERROR = (error: PublishError | 'invalid_schedule' | 'unreachable') =>
  error === 'unreachable' ? 'publishing.composerUnreachable' : error === 'invalid_schedule' ? 'publishing.composerPastSchedule' : ERROR_MESSAGE[error]

export function ComposerDialog({ brandId, prefill, initialDay, onClose }: { brandId: string; prefill: PostDetail | null; initialDay?: Day; onClose: () => void }) {
  const { t } = useI18n()
  const router = useRouter()
  const [state, dispatch] = useReducer(composerReducer, { prefill, initialDay }, ({ prefill: p, initialDay: d }) =>
    p ? fromPost(p) : emptyComposer(d ? defaultScheduleAt(d) : null),
  )
  const [targets, reloadTargets] = useShareTargets(brandId)
  const uploads = useUploads(brandId, dispatch)
  const [step, setStep] = useState<PostStep | null>(null)
  const [error, setError] = useState<PlainKey | null>(null)
  // A click while one is sending does nothing; the same choices again reuse the same post and job ids.
  const sending = useRef(false)
  const attempt = useRef<{ key: string; postId: string; jobIds: Record<string, string> } | null>(null)
  const sent = useRef<{ request: { postId: string; brandId: string; mediaIds: string[]; caption: string; scheduledAt?: Date }; targets: ReturnType<typeof postTargets> } | null>(null)

  // A Post again picks the accounts the post went to, once the brand's accounts are known.
  const picked = useRef(false)
  useEffect(() => {
    if (picked.current || !prefill || targets.at !== 'ready') return
    picked.current = true
    dispatch({ type: 'off', off: pickOnly(targets.targets, prefill.accounts.map((a) => a.accountId)) })
  }, [prefill, targets])

  const media = mediaFacts(state)
  const choices = choicesFor(targets.at === 'ready' ? targets.targets : [], state, media)
  const active = choices.filter((c) => c.active)
  const uploading = state.items.some((i) => i.mediaId === null && i.failed === null)
  const failed = state.items.filter((i) => i.failed).length
  const scheduleValid = state.scheduledAt === null || parseSchedule(state.scheduledAt) !== null
  const ready = state.items.length > 0 && !uploading && failed === 0 && active.length > 0 && active.every((c) => !c.needs) && scheduleValid

  // A single video has a cover: a frame of the picked file (or the saved one on a Post again), or a photo.
  const [only] = state.items
  const video = state.items.length === 1 && only.kind === 'video' && only.facts?.durationMs ? { item: only, durationMs: only.facts.durationMs } : null
  const videoSource = video?.item.file ?? video?.item.mediaId ?? null
  const videoSrc = useMemo(() => (videoSource instanceof Blob ? URL.createObjectURL(videoSource) : videoSource ? `/api/media/${videoSource}/file` : null), [videoSource])
  useEffect(() => () => void (videoSrc?.startsWith('blob:') && URL.revokeObjectURL(videoSrc)), [videoSrc])
  const [coverFor, setCoverFor] = useState<string | null>(null)
  const coverChoice = coverFor === 'all' ? null : active.find((c) => c.target.accountId === coverFor)
  const showCover = video && videoSrc && (coverFor === 'all' || coverChoice) ? { src: videoSrc, durationMs: video.durationMs } : null
  // The JPEG cut from each frame for Facebook and YouTube, by video and moment, so a retried Post doesn't cut and upload again.
  const frameJpegs = useRef(new Map<string, string>())

  function addFiles(files: File[]) {
    setError(uploads.add(files) ? 'publishing.composerWrongFiles' : null)
  }

  /** Crops each photo that needs it to the shape (once per shape), then one call makes the post and its jobs. */
  async function post() {
    if (sending.current || !ready) return
    const scheduledAt = state.scheduledAt !== null ? parseSchedule(state.scheduledAt) : null
    if (state.scheduledAt !== null && !scheduledAt) {
      setError(COMPOSE_ERROR('invalid_schedule'))
      return
    }
    sending.current = true
    setError(null)
    setStep({ at: 'sending', accounts: active.map((c) => c.target), scheduledAt })
    try {
      const mediaIds: string[] = []
      for (const item of state.items) {
        const shape = cropOf(state, item)
        let id = shape ? item.crops[shape] : item.mediaId
        if (shape && !id) {
          const source: Blob = item.file ?? (await (await fetch(`/api/media/${item.mediaId}/file`)).blob())
          const { blob, width, height } = await cropTo(source, shape)
          const meta = { fileName: jpegName(item.file?.name ?? 'photo', `-${shape.replace(':', 'x')}`), contentType: 'image/jpeg' as const, durationMs: null, width, height }
          id = await uploadBlob(brandId, blob, meta, new AbortController().signal, () => {})
          dispatch({ type: 'cropped', key: item.key, shape, mediaId: id })
        }
        mediaIds.push(id!)
      }
      const jpegs: Record<number, string> = {}
      for (const c of active) {
        if (!coverAsJpeg(c.target.platform) || c.cover?.kind !== 'frame' || !video || !videoSrc) continue
        const { ms } = c.cover
        const cut = `${video.item.key}:${ms}`
        if (!frameJpegs.current.has(cut)) {
          // A frame the browser can't cut leaves the video on the platform's own cover.
          const jpeg = await frameJpeg(videoSrc, ms).catch(() => null)
          if (jpeg) {
            const meta = { fileName: `cover-${ms}.jpg`, contentType: 'image/jpeg' as const, durationMs: null, width: jpeg.width, height: jpeg.height }
            frameJpegs.current.set(cut, await uploadBlob(brandId, jpeg.blob, meta, new AbortController().signal, () => {}))
          }
        }
        const id = frameJpegs.current.get(cut)
        if (id) jpegs[ms] = id
      }
      const key = JSON.stringify([mediaIds, state.caption, scheduledAt?.toISOString() ?? null, postTargets(active, {}, jpegs).map(({ jobId: _, ...t }) => t)])
      if (attempt.current?.key !== key) attempt.current = { key, postId: crypto.randomUUID(), jobIds: {} }
      const request = { postId: attempt.current.postId, brandId, mediaIds, caption: state.caption, ...(scheduledAt ? { scheduledAt } : {}) }
      const payload = postTargets(active, attempt.current.jobIds, jpegs)
      const result = await publishPost({ data: { ...request, targets: payload } })
      if (!result.ok) {
        setStep(null)
        return setError(COMPOSE_ERROR(result.error))
      }
      sent.current = { request, targets: payload }
      attempt.current = null
      setStep({
        at: 'posting',
        accounts: active.map((c) => c.target),
        jobs: result.results.flatMap((r) => (r.ok ? [r.job] : [])),
        errors: Object.fromEntries(result.results.flatMap((r) => (r.ok ? [] : [[r.accountId, r.error]]))),
        first: result.first,
        scheduledAt,
      })
      void router.invalidate()
    } catch {
      setStep(null)
      setError(COMPOSE_ERROR('unreachable'))
    } finally {
      sending.current = false
    }
  }

  async function retryMissing(target: { accountId: string }, jobId: string) {
    const last = sent.current
    const again = last?.targets.find((t) => t.accountId === target.accountId)
    if (!last || !again) return null
    const result = await publishPost({ data: { ...last.request, targets: [{ ...again, jobId }] } })
    return result.ok ? result.results[0] : null
  }

  const nameOf = (c: (typeof active)[number]) => targetName(c.target, t('publishing.account'))

  return (
    <Dialog labelledBy={showCover && !step ? 'cover-heading' : 'share-heading'} onClose={onClose}>
      {step ? (
        <PostProgress
          step={step}
          brandId={brandId}
          noun="post"
          retryMissing={retryMissing}
          onCompose={() => setStep(null)}
          footer={() => (
            <>
              <Link to="/calendar" onClick={onClose} className={`mt-6 w-full ${buttonClass('secondary')}`}>
                {t('publishing.composerSeeCalendar')}
              </Link>
              {!step.scheduledAt && <p className="mt-3 text-xs text-zinc-500">{t('publishing.composerCloseAnyTime')}</p>}
            </>
          )}
        />
      ) : (
        <>
          {showCover && (
            <CoverStep
              key={coverFor}
              brandId={brandId}
              forWhom={coverChoice ? nameOf(coverChoice) : t('publishing.composerAllAccounts')}
              video={showCover}
              cover={coverChoice ? coverChoice.cover : state.cover}
              framesOnly={coverChoice?.target.platform === 'tiktok'}
              grid={!coverChoice || coverChoice.target.platform === 'instagram'}
              keepsOwn={coverChoice ? [] : active.filter((c) => c.ownCover).map(nameOf)}
              keepsFrame={coverChoice ? [] : active.filter((c) => c.target.platform === 'tiktok' && !c.ownCover).map(nameOf)}
              onBack={() => setCoverFor(null)}
              onUse={(cover) => {
                dispatch(coverChoice ? { type: 'accountCover', accountId: coverChoice.target.accountId, cover } : { type: 'cover', cover })
                setCoverFor(null)
              }}
            />
          )}
          {/* Hidden, not unmounted, under the cover step, so TikTok's and YouTube's forms keep their choices. */}
          <div hidden={showCover !== null}>
            <h2 id="share-heading" className="text-xl font-semibold tracking-tight">
              {t('publishing.composerNewPost')}
            </h2>
            <MediaStrip state={state} dispatch={dispatch} onFiles={addFiles} onRemove={uploads.remove} />
            {failed > 0 && (
              <p role="alert" className="mt-2 text-xs text-red-700">
                {t('publishing.composerFilesFailed', { count: failed })}
              </p>
            )}
            {state.items.length > 0 && (
              <div className="mt-5">
                <PostForm
                  brandId={brandId}
                  reel={video && videoSrc ? { src: videoSrc, poster: video.item.previewUrl, onChoose: setCoverFor } : undefined}
                  targets={targets}
                  choices={choices}
                  media={media}
                  state={state}
                  dispatch={dispatch}
                  onReload={reloadTargets}
                />
              </div>
            )}
            {error && (
              <p role="alert" className="mt-4 rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-800">
                {t(error)}
              </p>
            )}
            {state.items.length > 0 && (
              <Button onClick={() => void post()} disabled={!ready} className="mt-6">
                {postLabel(t, active, state.scheduledAt !== null)}
              </Button>
            )}
          </div>
        </>
      )}
    </Dialog>
  )
}
