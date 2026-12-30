// The Videos page: a brand's video projects, the prompt that has the creator's agent start one, and the dialog that edits a title and description.
import { Link } from '@tanstack/react-router'
import { useId, useState } from 'react'
import { PromptToPaste, WhenConnected } from '#/components/agent-handoff'
import { useSize } from '#/components/carousel-editor/shared'
import { CarouselSlide, photoUrl } from '#/components/carousel-slide'
import { GlendyMark } from '#/components/glendy-mark'
import { Dialog } from '#/components/sheet'
import { Button, buttonClass, CARD, Field, FormError, TEXTAREA } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import { videoPrompt } from '#/lib/agent-handoff'
import { aspectRatio, type Aspect, type Slide } from '#/lib/carousel-doc'
import { ago } from '#/lib/format'
import { videoPosterPath } from '#/lib/videos'
import { updateVideoFn } from '#/server/videos/functions'
import type { VideoListItem } from '#/server/videos/videos'

/** "v2", read out as "Version 2". */
export function VersionBadge({ number }: { number: number }) {
  const { t } = useI18n()
  return (
    <span className="inline-flex h-6 flex-none items-center rounded-full bg-brand-50 px-2.5 text-xs font-semibold text-brand-700 tabular-nums">
      <span aria-hidden>{t('videos.version', { number })}</span>
      <span className="sr-only">{t('videos.versionLabel', { number })}</span>
    </span>
  )
}

export function VideoList({ brandId, videos, now }: { brandId: string; videos: VideoListItem[]; now: number }) {
  const { t } = useI18n()
  const [creating, setCreating] = useState(false)
  const newVideo = (
    <button type="button" onClick={() => setCreating(true)} className={buttonClass()}>
      {t('videos.newVideo')}
    </button>
  )

  return (
    <main className="mx-auto max-w-5xl px-4 pt-10 pb-20">
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">{t('common.navVideos')}</h1>
        {videos.length > 0 && newVideo}
      </div>
      {videos.length === 0 ? (
        <div className="mt-8 rounded-3xl border-2 border-dashed border-zinc-200 px-6 py-12 text-center">
          <GlendyMark size={72} mood="happy" className="mx-auto" />
          <h2 className="mt-4 text-lg font-semibold tracking-tight">{t('videos.emptyTitle')}</h2>
          <p className="mx-auto mt-1 mb-6 max-w-sm text-sm text-zinc-600">{t('videos.emptyBody')}</p>
          {newVideo}
        </div>
      ) : (
        <ul className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {videos.map((video) => (
            <VideoCard key={video.id} video={video} now={now} />
          ))}
        </ul>
      )}
      {creating && <NewVideoDialog brandId={brandId} onClose={() => setCreating(false)} />}
    </main>
  )
}

function VideoCard({ video, now }: { video: VideoListItem; now: number }) {
  const { t, locale } = useI18n()
  const { latestDraft, thumbnail } = video
  return (
    <li>
      <Link
        to="/videos/$videoId"
        params={{ videoId: video.id }}
        className={`flex h-full flex-col overflow-hidden transition-colors hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-brand-500 ${CARD}`}
      >
        <span className="relative flex aspect-video items-center justify-center bg-zinc-100">
          {thumbnail ? (
            <span style={{ width: `${Math.min(1, aspectRatio(thumbnail.cover.aspect) / (16 / 9)) * 100}%` }}>
              <Thumbnail {...thumbnail.cover} conversionId={thumbnail.conversionId} />
            </span>
          ) : latestDraft?.hasPoster ? (
            <img src={videoPosterPath(latestDraft.id)} alt="" loading="lazy" className="absolute inset-0 size-full object-contain" />
          ) : (
            <svg aria-hidden viewBox="0 0 24 24" className="size-8 fill-none stroke-zinc-400 stroke-[1.5] [stroke-linecap:round] [stroke-linejoin:round]">
              <rect x="3" y="5" width="13" height="14" rx="3" />
              <path d="m16 10.5 5-3v9l-5-3" />
            </svg>
          )}
        </span>
        <span className="flex flex-1 flex-col p-4">
          <span className="flex items-start justify-between gap-3">
            <bdi className="line-clamp-2 min-w-0 font-medium break-words text-zinc-900">{video.title}</bdi>
            {latestDraft ? (
              <VersionBadge number={latestDraft.versionNumber} />
            ) : (
              <span className="flex-none text-xs leading-6 text-zinc-500">{t('videos.noDrafts')}</span>
            )}
          </span>
          <span className="mt-auto flex flex-wrap gap-x-3 pt-2 text-sm text-zinc-500">
            <span>{t('videos.files', { count: video.assetCount })}</span>
            <span>{t('videos.updated', { when: ago(video.updatedAt, locale, now) })}</span>
          </span>
        </span>
      </Link>
    </li>
  )
}

/** One of a video's thumbnails, at whatever width its box has. */
export function Thumbnail({ slide, aspect, conversionId }: { slide: Slide; aspect: Aspect; conversionId: string }) {
  const [ref, { width }] = useSize<HTMLSpanElement>()
  return (
    <span ref={ref} aria-hidden style={{ aspectRatio: aspectRatio(aspect) }} className="block w-full overflow-hidden">
      {width > 0 && <CarouselSlide slide={slide} aspect={aspect} width={width} photoSrc={(id) => photoUrl(conversionId, id)} />}
    </span>
  )
}

/** The prompt for a new video. It starts nothing: the creator's agent does, with create_video. */
function NewVideoDialog({ brandId, onClose }: { brandId: string; onClose: () => void }) {
  const { t } = useI18n()
  const heading = useId()
  // Names the video the agent makes. A new dialog is a new hand-off, so a new video.
  const [requestId] = useState(() => crypto.randomUUID())
  return (
    <Dialog labelledBy={heading} onClose={onClose}>
      <h2 id={heading} className="pe-10 text-lg font-semibold tracking-tight">
        {t('videos.newVideo')}
      </h2>
      <div className="mt-5 space-y-5">
        <WhenConnected>
          <PromptToPaste prompt={videoPrompt({ brandId, requestId })} />
        </WhenConnected>
      </div>
    </Dialog>
  )
}

/** Edits a video's title and description. */
export function VideoDialog({ video, onClose, onSaved }: { video: { id: string; title: string; description: string | null }; onClose: () => void; onSaved: () => unknown }) {
  const { t } = useI18n()
  const heading = useId()
  const [title, setTitle] = useState(video.title)
  const [description, setDescription] = useState(video.description ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function save() {
    setSaving(true)
    setError(null)
    const result = await updateVideoFn({ data: { videoId: video.id, title, description } }).catch(() => null)
    if (result?.ok) return void onSaved()
    setSaving(false)
    setError(t('videos.saveFailed'))
  }

  return (
    <Dialog labelledBy={heading} onClose={onClose}>
      <h2 id={heading} className="pe-8 text-lg font-semibold tracking-tight">
        {t('videos.editVideo')}
      </h2>
      <form
        className="mt-5 space-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <Field label={t('videos.title')} name="title" dir="auto" autoFocus required maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} />
        <label className="block text-sm">
          <span className="mb-1.5 block font-medium text-zinc-700">{t('videos.description')}</span>
          <textarea name="description" dir="auto" rows={3} maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} className={TEXTAREA} />
        </label>
        <FormError message={error} />
        <Button type="submit" disabled={saving || !title.trim()}>
          {saving ? t('common.saving') : t('videos.save')}
        </Button>
      </form>
    </Dialog>
  )
}

/** Asks before it deletes for good. */
/** `onDelete` answers with words when it was refused. */
export function DeleteDialog({ title, warning, confirm, onDelete, onClose, onDeleted }: { title: string; warning: string; confirm: string; onDelete: () => Promise<unknown>; onClose: () => void; onDeleted: () => Promise<void> }) {
  const { t } = useI18n()
  const heading = useId()
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function remove() {
    setDeleting(true)
    setError(null)
    const result = await onDelete().catch(() => null)
    // Already gone, from another tab, is gone.
    if (result && typeof result !== 'string') return onDeleted()
    setDeleting(false)
    setError(typeof result === 'string' ? result : t('videos.deleteFailed'))
  }

  return (
    <Dialog labelledBy={heading} onClose={onClose}>
      <h2 id={heading} className="pe-8 text-lg font-semibold tracking-tight break-words">
        {title}
      </h2>
      <p className="mt-2 text-sm text-zinc-700">{warning}</p>
      <div className="mt-4">
        <FormError message={error} />
      </div>
      <Button type="button" variant="danger" className="mt-4" onClick={() => void remove()} disabled={deleting}>
        {deleting ? t('videos.deleting') : confirm}
      </Button>
    </Dialog>
  )
}
