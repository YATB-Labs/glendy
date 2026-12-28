// Any file full screen: a video or audio player, a picture that zooms, a PDF or a text file. What a browser can't show gets
// its icon and Download. FileThumb is the small picture of a file, for the lists that open it.
import { useEffect, useState, type ReactNode } from 'react'
import { frameJpeg } from '#/components/composer/upload'
import { FullScreenViewer, THUMB_HEIGHT, VIEWER_BUTTON, type ViewerItem } from '#/components/full-screen-viewer'
import { buttonClass } from '#/components/ui'
import { VideoPlayer } from '#/components/video-player'
import { useI18n } from '#/i18n/react'
import type { FileKind } from '#/lib/file-kind'

export type ViewerFile = {
  id: string
  name: string
  kind: FileKind
  sizeBytes: number
  /** On this site: a PDF, a text and a video's frame are read by the page. */
  src: string
  /** A small picture of it, when there is one. */
  poster?: string
  /** What else to say of it, such as its size. */
  detail?: string
  download: string
  /** What to save it as, when its address doesn't say. */
  saveAs?: string
}

export function FileViewer({ files, id, actions, onGo, onClose }: { files: ViewerFile[]; id: string; actions?: ReactNode; onGo: (id: string) => void; onClose: () => void }) {
  const { t } = useI18n()
  // Pictures this browser can't read, such as a camera's raw file.
  const [unread, setUnread] = useState<string[]>([])
  const index = files.findIndex((file) => file.id === id)
  const file = files[index]
  if (!file) return null
  return (
    <FullScreenViewer
      label={file.name}
      items={files.map((f) => itemOf(f, f === file, unread.includes(f.id) ? undefined : () => setUnread((ids) => [...ids, f.id])))}
      index={index}
      words={{ previous: t('media.previousFile'), next: t('media.nextFile'), position: t('media.filePosition', { number: index + 1, total: files.length }) }}
      heading={
        <div className="min-w-0 text-sm">
          <p className="truncate font-medium">
            <bdi>{file.name}</bdi>
          </p>
          {file.detail && <p className="truncate text-zinc-400">{file.detail}</p>}
        </div>
      }
      actions={
        <>
          {actions}
          <a href={file.download} download={file.saveAs ?? true} aria-label={t('media.download')} title={t('media.download')} className={VIEWER_BUTTON}>
            <svg aria-hidden viewBox="0 0 24 24" className="size-5 fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round]">
              <path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 20h14" />
            </svg>
          </a>
        </>
      }
      onGo={(to) => onGo(files[to].id)}
      onClose={onClose}
    />
  )
}

/** `onUnread` is missing for a picture that didn't load. */
function itemOf(file: ViewerFile, open: boolean, onUnread: (() => void) | undefined): ViewerItem {
  const item = {
    id: file.id,
    label: file.name,
    goLabel: file.name,
    thumb: (
      <span className="block" style={{ width: THUMB_HEIGHT * 1.5, height: THUMB_HEIGHT }}>
        <FileThumb file={file} />
      </span>
    ),
  }
  if (!open) return { ...item, body: null }
  // Its box is the window, so it needs no size before it loads.
  if (file.kind === 'image' && onUnread) return { ...item, fit: (viewport) => viewport, draw: (size) => <img src={file.src} alt={file.name} draggable={false} onError={onUnread} style={size} className="max-w-none object-contain" /> }
  return { ...item, body: <Body file={file} /> }
}

function Body({ file }: { file: ViewerFile }) {
  if (file.kind === 'video') return <VideoPlayer src={file.src} poster={file.poster} label={file.name} className="size-full" />
  if (file.kind === 'audio')
    return (
      <div className="flex size-full flex-col items-center justify-center gap-8 px-6">
        <KindIcon kind="audio" className="size-20 text-zinc-500" />
        <audio dir="ltr" controls preload="metadata" src={file.src} aria-label={file.name} className="w-full max-w-xl" />
      </div>
    )
  if ((file.kind === 'pdf' && file.sizeBytes <= MAX_PDF_BYTES) || (file.kind === 'text' && file.sizeBytes <= MAX_TEXT_BYTES)) return <Document file={file} />
  return <NoPreview file={file} />
}

function NoPreview({ file }: { file: ViewerFile }) {
  const { t } = useI18n()
  return (
    <div className="flex size-full flex-col items-center justify-center gap-4 px-6 text-center">
      <KindIcon kind={file.kind} className="size-20 text-zinc-500" />
      <p className="text-sm text-zinc-300">{t('media.noPreview')}</p>
      <a href={file.download} download={file.saveAs ?? true} className={buttonClass('inverse')}>
        {t('media.download')}
      </a>
    </div>
  )
}

// The page holds the whole file while it shows.
const MAX_PDF_BYTES = 100 * 1024 ** 2
const MAX_TEXT_BYTES = 1024 ** 2

/** A PDF in the browser's own reader, or a text file's words. */
function Document({ file: { src, kind, name }, file }: { file: ViewerFile }) {
  const { t } = useI18n()
  const [read, setRead] = useState<{ pdf: string } | { text: string } | 'failed' | null>(null)
  useEffect(() => {
    let url: string | undefined
    const stopped = new AbortController()
    async function load() {
      if (kind === 'pdf' && !navigator.pdfViewerEnabled) return setRead('failed')
      const response = await fetch(src, { signal: stopped.signal })
      if (!response.ok) return setRead('failed')
      const bytes = await response.arrayBuffer()
      if (stopped.signal.aborted) return
      if (kind === 'text') return setRead({ text: new TextDecoder().decode(bytes) })
      // Files are served with a policy that keeps any page in them from running, and it stops the reader too. As a blob
      // with this type, the file is only ever a PDF.
      url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }))
      setRead({ pdf: url })
    }
    load().catch(() => stopped.signal.aborted || setRead('failed'))
    return () => {
      stopped.abort()
      if (url) URL.revokeObjectURL(url)
    }
  }, [src, kind])

  if (read === 'failed') return <NoPreview file={file} />
  if (!read) return <p className="grid size-full place-items-center text-sm text-zinc-300">{t('common.loading')}</p>
  if ('pdf' in read) return <iframe src={read.pdf} title={name} className="mx-auto block size-full max-w-5xl bg-white" />
  return (
    <pre dir="auto" className="mx-auto size-full max-w-4xl overflow-auto bg-white p-6 font-mono text-sm break-words whitespace-pre-wrap text-zinc-900 sm:rounded-2xl">
      {read.text}
    </pre>
  )
}

// Frames taken from videos, by address. One at a time: each holds a connection, and the player on the page needs one.
// shortcut: kept until the page is reloaded, about 100 KB each. Drop the oldest once a project has hundreds of clips.
const frames = new Map<string, Promise<string | null>>()
let taking: Promise<unknown> = Promise.resolve()

function frameOf(src: string) {
  let frame = frames.get(src)
  if (!frame) {
    frame = taking.then(() => frameJpeg(src, 100)).then(
      ({ blob }) => URL.createObjectURL(blob),
      () => null,
    )
    taking = frame
    frames.set(src, frame)
  }
  return frame
}

// shortcut: a picture is its own thumbnail. Make small copies, as Uploads does, once projects have many large photos.
const MAX_THUMB_BYTES = 20 * 1024 ** 2

/** Fills its box with a small picture of the file: the picture itself, a video's frame, or an icon. */
export function FileThumb({ file: { kind, src, poster, name, sizeBytes } }: { file: Pick<ViewerFile, 'kind' | 'src' | 'poster' | 'name' | 'sizeBytes'> }) {
  const [picture, setPicture] = useState<string | null>(poster ?? (kind === 'image' && sizeBytes <= MAX_THUMB_BYTES ? src : null))
  useEffect(() => {
    if (kind !== 'video' || poster) return
    let current = true
    void frameOf(src).then((frame) => current && setPicture(frame))
    return () => {
      current = false
    }
  }, [kind, src, poster])
  const extension = /\.(\w{1,6})$/.exec(name)?.[1]
  if (picture) return <img src={picture} alt="" loading="lazy" draggable={false} onError={() => setPicture(null)} className="size-full bg-zinc-100 object-cover" />
  return (
    <span className="flex size-full flex-col items-center justify-center gap-1 bg-zinc-100 text-zinc-500">
      <KindIcon kind={kind} className="size-7" />
      {extension && kind !== 'video' && <span className="text-xs font-medium uppercase">{extension}</span>}
    </span>
  )
}

const ICONS: Record<FileKind, ReactNode> = {
  video: (
    <>
      <rect x="3" y="5" width="13" height="14" rx="3" />
      <path d="m16 10.5 5-3v9l-5-3" />
    </>
  ),
  image: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="3" />
      <circle cx="9" cy="10" r="1.5" />
      <path d="m4 18 5.5-5 4 3.5 3-2.5 4 3.5" />
    </>
  ),
  audio: <path d="M4 10v4M8 6v12M12 9v6M16 4v16M20 10v4" />,
  pdf: <path d="M6 3h8l5 5v13H6ZM14 3v5h5M9 13h7M9 17h5" />,
  text: <path d="M6 3h8l5 5v13H6ZM14 3v5h5M9 13h7M9 17h5" />,
  other: <path d="M6 3h8l5 5v13H6ZM14 3v5h5" />,
}

function KindIcon({ kind, className }: { kind: FileKind; className: string }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className={`fill-none stroke-current stroke-[1.5] [stroke-linecap:round] [stroke-linejoin:round] ${className}`}>
      {ICONS[kind]}
    </svg>
  )
}
