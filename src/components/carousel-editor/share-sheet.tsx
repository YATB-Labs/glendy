// Share (docs/design/carousel-editor.md, "Export and download"): the slides in order to pick from, which both tabs use,
// at the carousel's own shape. Download renders the saved revision once and downloads the pick; Post sends the pick to connected accounts;
// Save as style keeps the pick in a carousel style.
import { Link } from '@tanstack/react-router'
import { useReducer, useRef, useState } from 'react'
import { CarouselSlide, photoUrl } from '#/components/carousel-slide'
import { GlendyMark } from '#/components/glendy-mark'
import { Dialog } from '#/components/sheet'
import { Button, buttonClass } from '#/components/ui'
import { EXPORT_SIZE, type CarouselDoc } from '#/lib/carousel-doc'
import type { CarouselSync } from '#/lib/carousel-sync'
import { siteConfig } from '#/lib/site'
import { MAX_TITLE } from '#/lib/styles'
import type { ExportView } from '#/server/carousel/exports'
import { draftPostCaption } from '#/server/carousel/functions'
import { Confetti } from './confetti'
import { FeedPreview } from './feed-preview'
import { FAILURE_COPY, renderExport, type Failure } from './share-export'
import { targetName } from '#/components/publish'
import { choicesFor, composerReducer, emptyComposer, parseSchedule } from '#/components/composer/composer-state'
import type { MediaFacts } from '#/lib/publish-rules'
import { PostForm, postLabel, useShareTargets, type CaptionDraftTarget } from '#/components/composer/post-form'
import { PostProgress } from '#/components/composer/post-progress'
import { postAgain, resumedPost, sendPost, useRunningPosts, type SentPost, type ShareStep } from './share-post'
import { StyleForm, StyleResult, afterResults, planStyle, sendStyle, styleReady, useBrandStyles, type StyleChoice, type StyleStep } from './share-style'
import { useSource } from './shared'

type Step = { at: 'start' } | { at: 'rendering' } | { at: 'ready'; export: ExportView } | { at: 'failed'; error: Failure }

/** Where the picked slides (0-based, sorted) download from: the whole zip, a zip of some, or one JPEG. */
function downloadUrl(done: ExportView, slides: number[]) {
  const image = slides.length === 1 ? done.images.find((i) => i.ordinal === slides[0]) : undefined
  if (image) return `${image.url}?download=1`
  return slides.length === done.images.length ? done.zipUrl : `${done.zipUrl}?slides=${slides.join(',')}`
}

/** Starts a download, which the export routes send as an attachment, so the editor stays put. */
function download(url: string | null) {
  if (!url) return
  const link = document.createElement('a')
  link.href = url
  link.download = ''
  link.click()
}

const downloadLabel = (n: number) => (n === 0 ? 'Pick a slide' : n === 1 ? 'Download slide' : `Download ${n} slides (.zip)`)

const TABS = [
  ['download', 'Download'],
  ['post', 'Post'],
  ['style', 'Save as style'],
] as const
type Tab = (typeof TABS)[number][0]

/** Download | Post | Save as style, as a WAI-ARIA tab list: the arrow keys move between them. */
function Tabs({ tab, disabled, onTab }: { tab: Tab; disabled: boolean; onTab: (tab: Tab) => void }) {
  return (
    <div role="tablist" aria-label="Share" className="mt-4 grid grid-cols-3 gap-1 rounded-full bg-zinc-100 p-1">
      {TABS.map(([id, label]) => (
        <button
          key={id}
          type="button"
          role="tab"
          id={`share-tab-${id}`}
          aria-selected={tab === id}
          aria-controls="share-panel"
          tabIndex={tab === id ? 0 : -1}
          disabled={disabled}
          onClick={() => onTab(id)}
          onKeyDown={(e) => {
            if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
            const at = TABS.findIndex(([t]) => t === id)
            const other = TABS[(at + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length][0]
            onTab(other)
            document.getElementById(`share-tab-${other}`)?.focus()
          }}
          className="h-9 truncate rounded-full px-2 text-sm font-medium text-zinc-600 transition-colors focus-visible:outline-2 focus-visible:outline-brand-500 disabled:cursor-not-allowed aria-selected:bg-white aria-selected:text-zinc-900 aria-selected:shadow-sm"
        >
          {label}
        </button>
      ))}
    </div>
  )
}

export function ShareSheet({
  carouselId,
  brandId,
  doc,
  sync,
  initialPreview,
  onClose,
}: {
  carouselId: string
  brandId: string
  doc: CarouselDoc
  sync: CarouselSync
  initialPreview?: boolean
  onClose: () => void
}) {
  const { conversionId } = useSource()
  const [step, setStep] = useState<Step>({ at: 'start' })
  const all = doc.slides.map((_, i) => i)
  const total = all.length
  const [picked, setPicked] = useState(all)
  const [width, height] = EXPORT_SIZE[doc.aspect]
  const count = `${total} ${total === 1 ? 'slide' : 'slides'}`
  const rendering = step.at === 'rendering'
  const [tab, setTab] = useState<Tab>('download')
  const [previewing, setPreviewing] = useState(() => Boolean(initialPreview && all.length > 0))
  // Post: the creator's choices live here so they survive a switch to Download. `off` holds the accounts turned off, so
  // every postable account is picked until then. Until the creator acts, the sheet follows this carousel's posts that
  // are still going, from an earlier opening.
  const [chosenPost, setPost] = useState<ShareStep | null>(null)
  const [draft, dispatch] = useReducer(composerReducer, undefined, emptyComposer)
  // Save as style: the choice lives here too. `newStyleId` is made once, so a retried save is the same new style.
  const [styleStep, setStyleStep] = useState<StyleStep>({ at: 'form' })
  const [styleChoice, setStyleChoice] = useState<StyleChoice>({ newStyle: { on: false, name: doc.title.slice(0, MAX_TITLE) }, overrides: {} })
  const [newStyleId] = useState(() => crypto.randomUUID())
  const [styles, reloadStyles] = useBrandStyles(brandId, carouselId)
  const styleCover = (w: number) => (
    <CarouselSlide slide={doc.slides[0]} aspect={doc.aspect} width={w} photoSrc={(id) => photoUrl(conversionId, id)} />
  )
  const saving = styleStep.at === 'saving'
  const [targets, reloadTargets] = useShareTargets(brandId)
  const running = useRunningPosts(brandId, carouselId)
  const post: ShareStep = chosenPost ?? resumedPost(running, targets) ?? { at: 'compose' }
  // The slides post as photos at the size the export draws them.
  const media = picked.map((): MediaFacts => ({ kind: 'image', sizeBytes: 0, durationMs: null, width, height }))
  const choices = choicesFor(targets.at === 'ready' ? targets.targets : [], draft, media)
  const active = choices.filter((c) => c.active)
  const attempt = useRef<{ key: string; postId: string; ids: Record<string, string> } | null>(null)
  const sent = useRef<SentPost | null>(null)
  const toggle = (i: number) => setPicked((now) => (now.includes(i) ? now.filter((n) => n !== i) : [...now, i].sort((a, b) => a - b)))

  async function run() {
    setStep({ at: 'rendering' })
    const done = await renderExport(carouselId, sync)
    if (!done.ok) return setStep({ at: 'failed', error: done.error })
    download(downloadUrl(done.export, picked))
    setStep({ at: 'ready', export: done.export })
  }

  async function startStyle() {
    setStyleStep({ at: 'saving' })
    const next = await sendStyle({ carouselId, sync, picked, total, plan: planStyle(styles, styleChoice, newStyleId, picked, total) })
    if (next.at !== 'result' || next.results.some((r) => 'error' in r)) reloadStyles()
    setStyleStep(next)
  }

  async function handleDraftCaption(target: CaptionDraftTarget) {
    if (picked.length === 0) return { ok: false as const, error: 'bad_slides' as const }
    try {
      await sync.whenSaved()
      return await draftPostCaption({
        data: {
          carouselId,
          requestId: crypto.randomUUID(),
          ordinals: picked,
          platform: target.platform,
          maxLength: target.maxLength,
        },
      })
    } catch {
      return { ok: false as const, error: 'caption_failed' as const }
    }
  }

  async function startPost() {
    const scheduledAt = draft.scheduledAt !== null ? parseSchedule(draft.scheduledAt) : null
    if (draft.scheduledAt !== null && !scheduledAt) {
      setPost({ at: 'failed', error: 'invalid_schedule' })
      return
    }
    // The same choices are the same attempt, so a retried click asks for the same jobs.
    const key = JSON.stringify([active.map((c) => [c.target.accountId, c.ownCaption && c.caption, c.settings]), picked, draft.caption, doc.aspect, scheduledAt?.toISOString() ?? null])
    if (attempt.current?.key !== key) attempt.current = { key, postId: crypto.randomUUID(), ids: {} }
    setPost({ at: 'sending', accounts: active.map((c) => c.target), scheduledAt })
    const next = await sendPost({ postId: attempt.current.postId, carouselId, sync, picked, caption: draft.caption, scheduledAt, active, jobIds: attempt.current.ids })
    if (next.sent) {
      attempt.current = null
      sent.current = next.sent
    }
    setPost(next.step)
  }

  return (
    <>
    <Dialog labelledBy="share-heading" onClose={onClose}>
      {step.at === 'ready' ? (
        <div className="flex flex-col items-center text-center">
          {step.export.first && <Confetti />}
          <GlendyMark size={72} mood="happy" />
          <h2 id="share-heading" className="mt-4 text-xl font-semibold tracking-tight">
            {step.export.first ? 'Your first carousel is ready' : 'Your carousel is ready'}
          </h2>
          <p className="mt-1 text-sm text-zinc-600">
            {picked.length === 1 ? `1 slide as a ${width} × ${height} JPEG.` : `${picked.length} slides as ${width} × ${height} JPEGs in one zip.`} The download has started.
          </p>
          <a href={downloadUrl(step.export, picked) ?? undefined} download className={`mt-6 w-full ${buttonClass('primary')}`}>
            {downloadLabel(picked.length)}
          </a>
        </div>
      ) : styleStep.at === 'result' ? (
        <StyleResult
          step={styleStep}
          styles={styles}
          cover={styleCover}
          onBack={() => {
            setStyleChoice(afterResults(styleChoice, styleStep.results, newStyleId))
            setStyleStep({ at: 'form' })
          }}
        />
      ) : post.at === 'sending' || post.at === 'posting' ? (
        <PostProgress
          step={post}
          brandId={brandId}
          noun="carousel"
          retryMissing={(target, jobId) => postAgain(sent.current, target.accountId, jobId)}
          onCompose={() => {
            setPost({ at: 'compose' })
            setTab('post')
          }}
          footer={(stopped) =>
            stopped ? (
              <Button
                onClick={() => {
                  setPost({ at: 'compose' })
                  setTab('download')
                }}
                className="mt-6"
              >
                Download instead
              </Button>
            ) : (
              post.scheduledAt && (
                <Link to="/calendar" onClick={onClose} className={`mt-6 w-full ${buttonClass('secondary')}`}>
                  See it in your calendar
                </Link>
              )
            )
          }
        />
      ) : (
        <>
          <h2 id="share-heading" className="text-xl font-semibold tracking-tight">
            Share
          </h2>
          <Tabs tab={tab} disabled={rendering || saving} onTab={setTab} />
          <div className="mt-4 flex items-center justify-end gap-3 text-sm text-zinc-600">
            <span aria-live="polite" className="mr-auto tabular-nums">
              {picked.length} of {total}
            </span>
            <button type="button" disabled={rendering || saving || picked.length === 0} onClick={() => setPreviewing(true)} className={buttonClass('secondary', 'sm')}>
              Preview
            </button>
            <button type="button" disabled={rendering || saving} onClick={() => setPicked(picked.length === total ? [] : all)} className={buttonClass('secondary', 'sm')}>
              {picked.length === total ? 'Select none' : 'Select all'}
            </button>
          </div>
          <ol aria-label="Slides in order" className="mt-3 flex gap-3 overflow-x-auto p-1 pb-2">
            {doc.slides.map((s, i) => {
              const on = picked.includes(i)
              return (
                <li key={s.id} className="shrink-0">
                  <button
                    type="button"
                    aria-pressed={on}
                    aria-label={`Slide ${i + 1}`}
                    disabled={rendering || saving}
                    onClick={() => toggle(i)}
                    className="relative block cursor-pointer rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 disabled:cursor-default"
                  >
                    <div className={`overflow-hidden rounded-xl ring-2 motion-safe:transition ${on ? 'ring-brand-500' : 'opacity-40 ring-transparent'}`}>
                      <CarouselSlide slide={s} aspect={doc.aspect} width={88} photoSrc={(id) => photoUrl(conversionId, id)} />
                    </div>
                    <span aria-hidden className={`absolute top-1.5 right-1.5 flex size-5 items-center justify-center rounded-full ${on ? 'bg-brand-600 text-white' : 'bg-white ring-1 ring-zinc-300'}`}>
                      {on && (
                        <svg viewBox="0 0 16 16" className="size-3 fill-none stroke-current stroke-[2.5] [stroke-linecap:round] [stroke-linejoin:round]">
                          <path d="m3.5 8.5 3 3 6-7" />
                        </svg>
                      )}
                    </span>
                    <span className="mt-1 block text-center text-xs text-zinc-500 tabular-nums">{String(i + 1).padStart(2, '0')}.jpg</span>
                  </button>
                </li>
              )
            })}
          </ol>
          <div role="tabpanel" id="share-panel" aria-labelledby={`share-tab-${tab}`}>
            {tab === 'download' ? (
              <>
                {step.at === 'failed' && (
                  <p role="alert" className="mt-4 rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-800">
                    {siteConfig.name} couldn't export your carousel. {FAILURE_COPY[step.error]} Your slides are unchanged, so try again.
                  </p>
                )}
                <p role="status" className="mt-4 text-sm text-zinc-600 empty:hidden">
                  {rendering ? `Drawing ${count} at full size. A few seconds each.` : ''}
                </p>
              </>
            ) : tab === 'style' ? (
              <div className="mt-4">
                <StyleForm
                  styles={styles}
                  choice={styleChoice}
                  total={total}
                  cover={styleCover}
                  failure={styleStep.at === 'failed' ? styleStep.error : null}
                  onChoice={setStyleChoice}
                  onReload={reloadStyles}
                />
              </div>
            ) : (
              <div className="mt-4">
                <PostForm
                  brandId={brandId}
                  targets={targets}
                  choices={choices}
                  media={media}
                  state={draft}
                  dispatch={dispatch}
                  onReload={reloadTargets}
                  onDraftCaption={handleDraftCaption}
                  draftCaptionDisabled={picked.length === 0}
                  reasons={{ bad_aspect_ratio: `Instagram carousels can't be ${doc.aspect}. Change the shape at the top of the editor.` }}
                >
                  {post.at === 'failed' && (
                    <p role="alert" className="mt-3 rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-800">
                      {siteConfig.name} couldn't post your carousel. {FAILURE_COPY[post.error]} Your slides are unchanged, so try again.
                    </p>
                  )}
                </PostForm>
              </div>
            )}
          </div>
          {tab === 'download' ? (
            <Button onClick={() => void run()} disabled={rendering || picked.length === 0} className="mt-6">
              {rendering ? 'Exporting…' : step.at === 'failed' ? 'Try again' : downloadLabel(picked.length)}
            </Button>
          ) : tab === 'style' ? (
            <Button onClick={() => void startStyle()} disabled={saving || !styleReady(styles, styleChoice, newStyleId, picked, total)} className="mt-6">
              {saving ? 'Saving…' : 'Save to selected styles'}
            </Button>
          ) : (
            <Button
              onClick={() => void startPost()}
              disabled={active.length === 0 || picked.length === 0 || active.some((c) => c.needs) || (draft.scheduledAt !== null && parseSchedule(draft.scheduledAt) === null)}
              className="mt-6"
            >
              {picked.length === 0 ? 'Pick a slide' : postLabel(active, draft.scheduledAt !== null)}
            </Button>
          )}
        </>
      )}
    </Dialog>
    {previewing && (
      <FeedPreview
        slides={picked.map((i) => doc.slides[i]).filter((s): s is (typeof doc.slides)[number] => Boolean(s))}
        aspect={doc.aspect}
        caption={draft.caption}
        accounts={active.map((c) => ({ platform: c.target.platform, name: targetName(c.target), caption: c.caption }))}
        onClose={() => setPreviewing(false)}
      />
    )}
    </>
  )
}
