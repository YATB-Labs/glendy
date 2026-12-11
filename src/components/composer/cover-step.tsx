// The cover step (the content calendar spec, "reels: cover and trial"): a moment of the video on the carousel editor's
// scrubber, fed by frames the browser cuts from the video itself, or an uploaded photo for Instagram and Facebook.
// It takes the composer's place until Back or Use.
import { useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { PreviewBar, Scrubber } from '#/components/carousel-editor/timeline'
import { Button, buttonClass } from '#/components/ui'
import { clock } from '#/lib/format'
import type { Cover } from '#/lib/meta-publish'
import { isPhoto, jpegName, openVideo, seekTo, toJpeg, uploadBlob } from './upload'

type Props = {
  brandId: string
  /** "all accounts", or the account's name. */
  forWhom: string
  video: { src: string; durationMs: number }
  cover: Cover | null
  /** TikTok takes a frame only. */
  framesOnly: boolean
  /** Shows the middle square Instagram's grid crops the cover to. */
  grid: boolean
  /** On All: the accounts that keep their own cover, and the TikTok accounts an upload leaves on their frame. */
  keepsOwn: string[]
  keepsFrame: string[]
  onBack: () => void
  onUse: (cover: Cover) => void
}

export function CoverStep({ brandId, forWhom, video, cover, framesOnly, grid, keepsOwn, keepsFrame, onBack, onUse }: Props) {
  const [from, setFrom] = useState<'video' | 'upload'>(cover?.kind === 'image' ? 'upload' : 'video')
  const [ms, setMs] = useState(cover?.kind === 'frame' ? cover.ms : 0)
  const [unplayable, setUnplayable] = useState(false)
  const notes = [
    ...keepsOwn.map((name) => `${name} · keeps its own cover.`),
    ...(from === 'upload' ? keepsFrame.map((name) => `${name} · TikTok covers come from the video, so it keeps its frame.`) : []),
  ]
  const noteList = notes.length > 0 && (
    <ul className="mt-3 space-y-0.5 text-xs text-zinc-600">
      {notes.map((note) => (
        <li key={note}>{note}</li>
      ))}
    </ul>
  )
  return (
    <>
      <div className="flex items-center gap-2 pr-10">
        <button type="button" onClick={onBack} aria-label="Back" className={`${buttonClass('secondary', 'sm')} size-9 px-0`}>
          <span aria-hidden>←</span>
        </button>
        <h2 id="cover-heading" className="text-xl font-semibold tracking-tight">
          Cover
        </h2>
        <span className="truncate text-sm text-zinc-500">· {forWhom}</span>
      </div>
      {!framesOnly && (
        <div role="radiogroup" aria-label="Cover from" className="mt-4 grid grid-cols-2 gap-0.5 rounded-full bg-zinc-100 p-0.5">
          {(['video', 'upload'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              role="radio"
              aria-checked={from === tab}
              onClick={() => setFrom(tab)}
              className="h-9 cursor-pointer rounded-full text-sm font-medium text-zinc-600 focus-visible:outline-2 focus-visible:outline-brand-500 aria-checked:bg-white aria-checked:text-zinc-900 aria-checked:shadow-sm"
            >
              {tab === 'video' ? 'From the video' : 'Upload'}
            </button>
          ))}
        </div>
      )}
      {from === 'video' ? (
        unplayable ? (
          <p role="status" className="mt-4 rounded-2xl bg-zinc-50 px-4 py-3 text-sm text-zinc-700">
            This browser can't play the video, so it keeps the first frame.{framesOnly ? '' : ' You can upload a photo instead.'}
          </p>
        ) : (
          <>
            <div className="mt-4 rounded-3xl bg-zinc-50 p-3">
              <FramePreview src={video.src} ms={ms} grid={grid} onFail={() => setUnplayable(true)} />
            </div>
            <Scrubber
              durationMs={video.durationMs}
              timeMs={ms}
              label="Cover frame"
              valueText={clock(ms)}
              onPreview={setMs}
              filmstrip={(start, end, width) => <VideoFilmstrip src={video.src} from={start} to={end} width={width} />}
            />
            {noteList}
            <div className="mt-4">
              <PreviewBar ms={ms} saving={false} onCancel={onBack} onSave={() => onUse({ kind: 'frame', ms })} saveLabel="Use this frame" oneLine />
            </div>
          </>
        )
      ) : (
        <UploadCover brandId={brandId} cover={cover} notes={noteList} onUse={onUse} />
      )}
    </>
  )
}

/** The video paused at `ms`, 9:16 like a reel. */
function FramePreview({ src, ms, grid, onFail }: { src: string; ms: number; grid: boolean; onFail: () => void }) {
  const video = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    const v = video.current
    if (!v) return
    const seek = () => (v.currentTime = ms / 1000)
    if (v.readyState >= 1) seek()
    else v.addEventListener('loadedmetadata', seek, { once: true })
  }, [ms])
  return (
    <div className="relative mx-auto aspect-[9/16] h-64 overflow-hidden rounded-2xl bg-zinc-800 sm:h-72">
      <video
        ref={video}
        src={src}
        muted
        playsInline
        preload="auto"
        aria-hidden
        onError={onFail}
        onLoadedMetadata={(e) => e.currentTarget.videoWidth === 0 && onFail()}
        className="size-full object-cover"
      />
      {grid && (
        <span aria-hidden className="absolute inset-x-0 top-[21.875%] h-[56.25%] border-y border-dashed border-white/80">
          <span className="absolute top-1.5 right-1.5 rounded-full bg-zinc-900/70 px-1.5 text-[10px] font-semibold text-white">grid</span>
        </span>
      )}
    </div>
  )
}

const TILE_WIDTH = 32

/** Frames of the window [from, to] behind the scrubber, cut by the browser from the video one at a time. */
function VideoFilmstrip({ src, from, to, width }: { src: string; from: number; to: number; width: number }) {
  const [tiles, setTiles] = useState<string[]>([])
  const count = Math.max(1, Math.round(width / TILE_WIDTH))
  useEffect(() => {
    if (!width) return
    let stopped = false
    let close = () => {}
    // Waits out a pan before cutting frames for the new window.
    const timer = setTimeout(async () => {
      try {
        const opened = await openVideo(src)
        close = opened.close
        const canvas = Object.assign(document.createElement('canvas'), { width: TILE_WIDTH * 2, height: 112 })
        const context = canvas.getContext('2d')!
        const urls: string[] = []
        for (let i = 0; i < count && !stopped; i++) {
          await seekTo(opened.video, from + ((i + 0.5) * (to - from)) / count)
          const { videoWidth: w, videoHeight: h } = opened.video
          const scale = Math.max(canvas.width / w, canvas.height / h)
          context.drawImage(opened.video, (canvas.width - w * scale) / 2, (canvas.height - h * scale) / 2, w * scale, h * scale)
          urls.push(canvas.toDataURL('image/jpeg', 0.7))
          if (!stopped) setTiles([...urls])
        }
      } catch {
        // No frames: the track stays plain.
      } finally {
        close()
      }
    }, 150)
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [src, from, to, width, count])
  return (
    <div aria-hidden className="absolute inset-0 flex overflow-hidden rounded-2xl opacity-70">
      {tiles.map((url, i) => (
        <span key={i} className="h-full shrink-0 bg-cover bg-center" style={{ width: width / count, backgroundImage: `url(${url})` }} />
      ))}
    </div>
  )
}

/** A photo for the cover, redrawn as a JPEG and uploaded as soon as it is picked. */
function UploadCover({ brandId, cover, notes, onUse }: { brandId: string; cover: Cover | null; notes: ReactNode; onUse: (cover: Cover) => void }) {
  const [photo, setPhoto] = useState<{ url: string; mediaId: string | null; failed: boolean } | null>(
    cover?.kind === 'image' ? { url: `/api/media/${cover.mediaId}/file`, mediaId: cover.mediaId, failed: false } : null,
  )
  const [over, setOver] = useState(false)
  const made = useRef<string[]>([])
  const abort = useRef<AbortController | null>(null)
  useEffect(() => {
    const urls = made.current
    return () => {
      abort.current?.abort()
      urls.forEach((url) => URL.revokeObjectURL(url))
    }
  }, [])

  async function pick(file: File | undefined) {
    if (!file || !isPhoto(file)) return
    abort.current?.abort()
    const controller = (abort.current = new AbortController())
    let url = ''
    try {
      const { blob, width, height } = await toJpeg(file)
      if (controller.signal.aborted) return
      url = URL.createObjectURL(blob)
      made.current.push(url)
      setPhoto({ url, mediaId: null, failed: false })
      const mediaId = await uploadBlob(brandId, blob, { fileName: jpegName(file.name, '-cover'), contentType: 'image/jpeg', durationMs: null, width, height }, controller.signal, () => {})
      setPhoto((p) => (p?.url === url ? { ...p, mediaId } : p))
    } catch {
      if (!controller.signal.aborted) setPhoto((p) => (p?.url === url || !url ? { url, mediaId: null, failed: true } : p))
    }
  }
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
      void pick(e.dataTransfer.files[0])
    },
  }
  const uploading = photo !== null && photo.mediaId === null && !photo.failed
  return (
    <>
      <div className="mt-4 grid grid-cols-2 gap-3">
        <div className="relative aspect-[9/16] overflow-hidden rounded-2xl bg-zinc-100">
          {photo?.url && <img src={photo.url} alt="The cover photo" className={`size-full object-cover ${uploading ? 'opacity-60 motion-safe:animate-pulse' : ''}`} />}
          {photo && (
            <button
              type="button"
              aria-label="Remove the cover photo"
              onClick={() => {
                abort.current?.abort()
                setPhoto(null)
              }}
              className="absolute top-1.5 right-1.5 flex size-6 cursor-pointer items-center justify-center rounded-full bg-white text-sm text-zinc-600 shadow ring-1 ring-zinc-200 hover:bg-zinc-100 focus-visible:outline-2 focus-visible:outline-brand-500"
            >
              ×
            </button>
          )}
        </div>
        <label
          {...drop}
          className={`flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-3 text-center transition-colors has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-brand-500 ${
            over ? 'border-brand-500 bg-brand-50/60' : 'border-zinc-300 hover:border-zinc-400 hover:bg-zinc-50'
          }`}
        >
          <input
            type="file"
            accept="image/*"
            aria-label="Cover photo"
            className="sr-only"
            onChange={(e) => {
              void pick(e.target.files?.[0])
              e.target.value = ''
            }}
          />
          <span className="text-sm font-medium text-zinc-900">
            Drop {photo ? 'another' : 'a photo'}, or <span className="text-brand-700">browse</span>
          </span>
          <span className="mt-1 text-xs text-zinc-500">9:16 works best</span>
        </label>
      </div>
      {photo?.failed && (
        <p role="alert" className="mt-2 text-xs text-red-700">
          That photo didn't upload. Try it again, or pick another.
        </p>
      )}
      {notes}
      <Button onClick={() => photo?.mediaId && onUse({ kind: 'image', mediaId: photo.mediaId })} disabled={!photo?.mediaId} className="mt-4">
        {uploading ? 'Uploading…' : 'Use this cover'}
      </Button>
    </>
  )
}
