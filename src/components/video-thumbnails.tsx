// The Thumbnails tab of a video: its thumbnails and cover photos under the name of the board each is on. The creator's
// agent makes them from a prompt, like carousels, and a click opens the board.
import { Link } from '@tanstack/react-router'
import { useEffect, useId, useState, type ReactNode } from 'react'
import { PromptToPaste, WhenConnected } from '#/components/agent-handoff'
import { FAILURE_KEYS, renderExport, type Failure } from '#/components/carousel-editor/share-export'
import { GlendyMark } from '#/components/glendy-mark'
import { CardMenu, MENU_ITEM } from '#/components/inspiration-carousels'
import { Dialog } from '#/components/sheet'
import { SizePicker } from '#/components/size-picker'
import { STYLE_NONE, StylePicker } from '#/components/style-picker'
import { FormError, buttonClass } from '#/components/ui'
import { DeleteDialog, Thumbnail } from '#/components/videos'
import { useI18n } from '#/i18n/react'
import { editThumbnailsPrompt, thumbnailPrompt } from '#/lib/agent-handoff'
import { aspectRatio, type Aspect } from '#/lib/carousel-doc'
import { removeCarousel } from '#/server/carousel/functions'
import type { StyleListItem } from '#/server/styles/styles'
import type { VideoThumbnails } from '#/server/videos/videos'

type Video = { id: string; brandId: string; title: string }

export function Thumbnails({ video, boards, onChange }: { video: Video; boards: VideoThumbnails[]; onChange: () => Promise<void> }) {
  const { t } = useI18n()
  const [creating, setCreating] = useState(false)

  // The creator's agent makes them in another window: coming back shows them.
  useEffect(() => {
    const refresh = () => navigator.onLine && void onChange()
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [onChange])

  return (
    <>
      <button type="button" onClick={() => setCreating(true)} className={`w-full ${buttonClass('secondary', 'sm')}`}>
        <GlendyMark size={20} animated={false} />
        {t('videos.newThumbnail')}
      </button>
      {boards.length === 0 ? (
        <p className="mt-4 text-sm text-zinc-600">{t('videos.thumbnailsEmpty')}</p>
      ) : (
        <ul className="mt-5 space-y-6">
          {boards.map((board) => (
            <Board key={board.carouselId} video={video} board={board} onChange={onChange} />
          ))}
        </ul>
      )}
      {creating && <NewThumbnailDialog video={video} onClose={() => setCreating(false)} />}
    </>
  )
}

const TILE = 'block overflow-hidden rounded-2xl ring-1 ring-zinc-900/5 transition-opacity hover:opacity-85 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500'

function Board({ video, board, onChange }: { video: Video; board: VideoThumbnails; onChange: () => Promise<void> }) {
  const { t } = useI18n()
  const heading = useId()
  const [prompting, setPrompting] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [download, setDownload] = useState<'preparing' | Failure | null>(null)
  const { carouselId, conversionId, title, aspect, slides, ordinals } = board
  const link = { to: '/carousels/$conversionId/$carouselId', params: { conversionId, carouselId } } as const

  async function save() {
    setDownload('preparing')
    const done = await renderExport(carouselId)
    setDownload(done.ok ? null : done.error)
    if (done.ok && done.export.zipUrl) window.location.assign(`${done.export.zipUrl}?slides=${ordinals.join()}`)
  }

  return (
    <li aria-labelledby={heading}>
      <div className="flex items-center justify-between gap-2">
        <h3 id={heading} className="min-w-0 text-sm font-semibold">
          <Link {...link} dir="auto" className="block truncate rounded-md hover:underline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500">
            {title}
          </Link>
        </h3>
        <CardMenu label={title} moreLabel={t('videos.thumbnailMore', { board: title })} removeLabel={t('common.delete')} onRemove={() => setDeleting(true)}>
          <button type="button" role="menuitem" onClick={() => setPrompting(true)} className={MENU_ITEM}>
            {t('videos.editWithAi')}
          </button>
          {slides.length > 0 && (
            <button type="button" role="menuitem" disabled={download === 'preparing'} onClick={() => void save()} className={MENU_ITEM}>
              {t('videos.thumbnailDownload')}
            </button>
          )}
        </CardMenu>
      </div>
      <p role="status" className="text-sm text-zinc-600">
        {download === 'preparing' && t('videos.thumbnailDownloading')}
      </p>
      <FormError message={download && download !== 'preparing' ? t(FAILURE_KEYS[download]) : null} />
      <ul className={`mt-2 grid gap-2.5 ${aspectRatio(aspect) < 1 ? 'grid-cols-3 @xl:grid-cols-5' : 'grid-cols-2 @xl:grid-cols-3'}`}>
        {slides.map((slide, i) => (
          <li key={slide.id}>
            <Link {...link} aria-label={t('videos.thumbnailOpen', { board: title, number: i + 1 })} className={TILE}>
              <Thumbnail slide={slide} aspect={aspect} conversionId={conversionId} />
            </Link>
          </li>
        ))}
        {slides.length === 0 && (
          <li>
            <Link {...link} style={{ aspectRatio: aspectRatio(aspect) }} className={`${TILE} flex! items-center justify-center bg-zinc-100 text-sm font-medium text-zinc-600`}>
              {t('videos.thumbnailInProgress')}
            </Link>
          </li>
        )}
      </ul>
      {prompting && (
        <PromptDialog title={t('videos.editWithAi')} onClose={() => setPrompting(false)}>
          <PromptToPaste prompt={editThumbnailsPrompt(video, board)} />
        </PromptDialog>
      )}
      {deleting && (
        <DeleteDialog
          title={t('videos.thumbnailDeleteTitle', { board: title })}
          warning={t('videos.thumbnailDeleteWarning')}
          confirm={t('videos.thumbnailDeleteConfirm')}
          onDelete={() => removeCarousel({ data: { carouselId } })}
          onClose={() => setDeleting(false)}
          onDeleted={async () => {
            await onChange()
            setDeleting(false)
          }}
        />
      )}
    </li>
  )
}

function PromptDialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const heading = useId()
  return (
    <Dialog labelledBy={heading} onClose={onClose}>
      <h2 id={heading} className="pe-10 text-lg font-semibold tracking-tight">
        {title}
      </h2>
      <div className="mt-5 space-y-5">
        <WhenConnected>{children}</WhenConnected>
      </div>
    </Dialog>
  )
}

function NewThumbnailDialog({ video, onClose }: { video: Video; onClose: () => void }) {
  const { t } = useI18n()
  return (
    <PromptDialog title={t('videos.newThumbnail')} onClose={onClose}>
      <NewThumbnailPrompt video={video} />
    </PromptDialog>
  )
}

const SHAPES = [
  { aspect: '16:9', name: 'videos.thumbnailHorizontal', box: 'h-8 w-14' },
  { aspect: '9:16', name: 'videos.thumbnailVertical', box: 'h-10 w-6' },
] as const

/** A style, a shape, and the prompt that names them. The creator picks the shape: none is picked for them. */
function NewThumbnailPrompt({ video }: { video: Video }) {
  const { t } = useI18n()
  const group = useId()
  // Names the board the agent makes. A new dialog is a new hand-off, so a new board.
  const [requestId] = useState(() => crypto.randomUUID())
  const [styles, setStyles] = useState<StyleListItem[]>([])
  const [chosen, setChosen] = useState(STYLE_NONE)
  const [styleError, setStyleError] = useState<string | null>(null)
  const [aspect, setAspect] = useState<Aspect | null>(null)
  const [other, setOther] = useState(false)
  const picked = styles.find((s) => s.id === chosen)

  return (
    <>
      <div className="space-y-1.5">
        <StylePicker
          brandId={video.brandId}
          value={chosen}
          onChange={setChosen}
          onStylesChange={setStyles}
          onError={setStyleError}
          noneOption={{ label: t('mcp.handoffStyleNone'), detail: t('videos.thumbnailStyleNoneDetail') }}
        />
        <FormError message={styleError} />
      </div>
      <fieldset>
        <legend className="mb-1.5 text-sm font-medium text-zinc-700">{t('videos.thumbnailShape')}</legend>
        <div className="grid grid-cols-2 gap-2.5">
          {SHAPES.map((shape) => (
            <label
              key={shape.aspect}
              className="group flex h-26 cursor-pointer flex-col items-center justify-center gap-2 rounded-3xl border border-zinc-200 text-sm font-medium text-zinc-900 transition-colors hover:border-brand-300 has-checked:border-brand-500 has-checked:bg-brand-50 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-brand-500"
            >
              <input
                type="radio"
                name={group}
                checked={!other && aspect === shape.aspect}
                onChange={() => {
                  setOther(false)
                  setAspect(shape.aspect)
                }}
                className="sr-only"
              />
              <span aria-hidden className={`rounded-md border-2 border-zinc-400 group-has-checked:border-brand-600 ${shape.box}`} />
              <span>
                {t(shape.name)} <bdi className="font-normal text-zinc-500">{shape.aspect}</bdi>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <button
        type="button"
        aria-pressed={other}
        onClick={() => {
          setOther(true)
          setAspect('1:1')
        }}
        className="-mt-2 block cursor-pointer rounded-md text-sm font-medium text-brand-700 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500"
      >
        {t('videos.thumbnailOther')}
      </button>
      {other && aspect && <SizePicker value={aspect} onChange={setAspect} />}
      {aspect ? (
        <PromptToPaste prompt={thumbnailPrompt({ video, requestId, aspect, style: picked ? { id: picked.id, title: picked.title } : null })} />
      ) : (
        <p className="text-sm text-zinc-600">{t('videos.thumbnailChooseShape')}</p>
      )}
    </>
  )
}
