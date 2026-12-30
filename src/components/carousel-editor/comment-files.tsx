// Files on comments in the editor: their upload, their rows in the box while a message is written, and their pictures on
// a sent one.
import { useState } from 'react'
import { FileThumb, FileViewer, type ViewerFile } from '#/components/file-viewer'
import { sendParts } from '#/components/composer/upload'
import { useI18n } from '#/i18n/react'
import type { I18n } from '#/i18n/translate'
import { newId } from '#/lib/carousel-doc'
import { fileKind } from '#/lib/file-kind'
import { fileSize } from '#/lib/format'
import type { SlideCommentAttachment } from '#/lib/slide-comments'
import { uploadPartsPath, uploadPath } from '#/lib/uploads'
import { startUploadFn } from '#/server/library/functions'

/** A file on a message that is not sent yet. `progress` goes from 0 to 1. */
export type PendingFile = SlideCommentAttachment & { progress: number; status: 'uploading' | 'ready' | 'failed' }

// The files picked in this tab, by upload id. They show from here, also once sent, so nothing is downloaded again.
const picked = new Map<string, { file: File; url: string; stop: AbortController }>()

export function pickFile(file: File): PendingFile {
  const uploadId = newId('as')
  picked.set(uploadId, { file, url: URL.createObjectURL(file), stop: new AbortController() })
  // A type the browser gives with parameters, or none, is no use to the server.
  const contentType = /^[\w.+-]+\/[\w.+-]+$/.exec(file.type)?.[0] ?? 'application/octet-stream'
  return { uploadId, fileName: file.name, contentType, sizeBytes: file.size, progress: 0, status: 'uploading' }
}

export const stopUpload = (id: string) => picked.get(id)?.stop.abort()

// One at a time, as a project's files go up, whichever box they are in.
let uploading: Promise<unknown> = Promise.resolve()

/** Sends a picked file's bytes to the brand's Uploads, which show it once the message is sent. `change` hears how far it is, and how it ends unless it was stopped. */
export function uploadFile(brandId: string, { uploadId, fileName, contentType, sizeBytes }: PendingFile, change: (now: Partial<PendingFile>) => void) {
  const { file, stop } = picked.get(uploadId)!
  uploading = uploading.then(async () => {
    if (stop.signal.aborted) return
    try {
      const opened = await startUploadFn({ data: { brandId, uploadId, fileName, contentType, sizeBytes } })
      if (!opened.ok) throw new Error(opened.error)
      await sendParts(uploadPartsPath(uploadId), file, opened, stop.signal, (progress) => change({ progress }))
      change({ progress: 1, status: 'ready' })
    } catch {
      if (!stop.signal.aborted) change({ status: 'failed' })
    }
  })
}

const viewerFile = (brandId: string, { uploadId: id, fileName: name, contentType, sizeBytes }: SlideCommentAttachment, locale: string): ViewerFile => {
  const local = picked.get(id)?.url
  const src = local ?? uploadPath(brandId, id)
  return { id, name, kind: fileKind(name, contentType), sizeBytes, src, download: local ?? `${src}?download=1`, saveAs: name, detail: fileSize(sizeBytes, locale) }
}

const percent = (locale: I18n['locale'], value: number) => new Intl.NumberFormat(locale, { style: 'percent' }).format(value)
const RING = 'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand-500'

/** The files of a message being written, each with its progress. */
export function PendingFiles({ brandId, files, onRemove, onRetry }: { brandId: string; files: PendingFile[]; onRemove: (id: string) => void; onRetry: (file: PendingFile) => void }) {
  const { t, locale } = useI18n()
  if (!files.length) return null
  return (
    <ul className="mt-2 max-h-48 space-y-1.5 overflow-y-auto">
      {files.map((file) => (
        <li key={file.uploadId} className="flex items-center gap-2 text-xs">
          <span aria-hidden className="size-9 flex-none overflow-hidden rounded-lg [&_svg]:size-5 [&_svg+span]:hidden">
            <FileThumb file={viewerFile(brandId, file, locale)} />
          </span>
          <span className="min-w-0 flex-1">
            <bdi className="block truncate font-medium text-zinc-900">{file.fileName}</bdi>
            {file.status === 'failed' ? (
              <span className="text-red-700">
                {t('comments.uploadFailed')}{' '}
                <button type="button" onClick={() => onRetry(file)} className={`rounded font-semibold underline ${RING}`}>
                  {t('common.retry')}
                </button>
              </span>
            ) : (
              <span className="text-zinc-500 tabular-nums">{file.status === 'ready' ? fileSize(file.sizeBytes, locale) : t('comments.uploading', { percent: percent(locale, file.progress) })}</span>
            )}
          </span>
          <button
            type="button"
            aria-label={t('comments.removeFile', { name: file.fileName })}
            title={t('comments.removeFile', { name: file.fileName })}
            onClick={() => onRemove(file.uploadId)}
            className={`flex size-10 flex-none items-center justify-center rounded-full text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 lg:size-7 ${RING}`}
          >
            <svg aria-hidden viewBox="0 0 24 24" className="size-4 fill-none stroke-current stroke-2 [stroke-linecap:round]">
              <path d="m6 6 12 12M18 6 6 18" />
            </svg>
          </button>
        </li>
      ))}
    </ul>
  )
}

const SHOWN = 4

/** The files on a sent message. Each opens full screen, where the arrows go through all of them. */
export function Attachments({ brandId, files }: { brandId: string; files: SlideCommentAttachment[] }) {
  const { t, locale } = useI18n()
  const [opened, setOpened] = useState<string | null>(null)
  if (!files.length) return null
  const all = files.map((file) => viewerFile(brandId, file, locale))
  const more = all.length - SHOWN
  return (
    <>
      <ul className="mt-2 grid grid-cols-2 gap-2">
        {all.slice(0, SHOWN).map((file, i) => {
          const rest = more > 0 && i === SHOWN - 1 ? more : 0
          return (
            <li key={file.id} className="min-w-0">
              <button
                type="button"
                aria-label={rest ? t('comments.moreFiles', { count: rest + 1 }) : t('media.open', { name: file.name })}
                onClick={() => setOpened(file.id)}
                className={`relative block aspect-[4/3] w-full overflow-hidden rounded-xl border border-zinc-200 hover:border-zinc-400 ${rest ? '[&_svg]:hidden [&_svg+span]:hidden' : ''} ${RING}`}
              >
                <FileThumb file={file} />
                {rest > 0 && <span dir="ltr" className="absolute inset-0 flex items-center justify-center bg-zinc-900/60 text-base font-semibold text-white tabular-nums">{`+${rest + 1}`}</span>}
              </button>
              {!rest && <bdi className="mt-1 block truncate text-xs text-zinc-600">{file.name}</bdi>}
            </li>
          )
        })}
      </ul>
      {opened && <FileViewer files={all} id={opened} onGo={setOpened} onClose={() => setOpened(null)} />}
    </>
  )
}
