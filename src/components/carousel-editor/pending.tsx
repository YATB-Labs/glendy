// The editor while the draft is written, or after it failed (docs/design/carousel-editor.md, "States and failures"):
// Glendy's conversation live in its panel, the slides filling in from carousel.progress as each is written and written
// again, each one it works on ringed, and the layers of the slide it touched last.
import { useNavSlot } from '#/components/app-nav'
import { CarouselFailedCard, Cover } from '#/components/carousel'
import { CarouselSlide, photoUrl } from '#/components/carousel-slide'
import { CARD, buttonClass } from '#/components/ui'
import { isActive, type CarouselProgress, type ConversationMessageView } from '#/lib/carousel'
import { ASPECT_RATIO, type Aspect, type Slide } from '#/lib/carousel-doc'
import { siteConfig } from '#/lib/site'
import type { CarouselView } from '#/server/carousel/carousels'
import type { PostSummary } from '#/server/carousel/conversions'
import { EditorPage, TopBar } from './chrome'
import { Conversation } from './conversation'
import { useSize, useSource } from './shared'

type PendingProps = {
  carousel: CarouselView
  /** The draft's conversation so far, empty before it starts. */
  messages: ConversationMessageView[]
  /** The video's post, whose cover shows while Glendy watches it. */
  post: Pick<PostSummary, 'id' | 'hasCover'>
  /** "My video · TikTok · 0:48", in the request. */
  videoLine: string
}

/** What Glendy is doing, in a few words, for the top bar. */
function chipOf(progress: CarouselProgress | null) {
  if (!progress || progress.phase === 'reading') return 'Watching your video'
  if (progress.phase === 'saving') return 'Saving your draft'
  if (!progress.plan) return 'Writing the outline'
  const active = progress.slideStatus.flatMap((s, i) => (isActive(s) ? [i] : []))
  if (active.length > 1) return `Designing ${active.length} slides`
  if (active.length === 0) return 'Designing'
  return `${progress.slideStatus[active[0]] === 'checking' ? 'Checking' : 'Designing'} slide ${active[0] + 1}`
}

/** A written slide, drawn by the one renderer, its layers dropping in one after another each time it is rewritten. */
function WrittenSlot({ slide, index, aspect }: { slide: Slide; index: number; aspect: Aspect }) {
  const { conversionId } = useSource()
  const [ref, { width }] = useSize<HTMLDivElement>()
  return (
    <div
      ref={ref}
      aria-label={`Slide ${index + 1}`}
      role="img"
      style={{ aspectRatio: ASPECT_RATIO[aspect] }}
      className="overflow-hidden rounded-xl shadow-soft motion-safe:[&_[data-layer-box]]:animate-drop-in [&_[data-layer-box]]:[animation-delay:calc(var(--i)*90ms)]"
    >
      {width > 0 && <CarouselSlide key={slide.id} slide={slide} aspect={aspect} width={width} photoSrc={(id) => photoUrl(conversionId, id)} />}
    </div>
  )
}

function Slots({ progress }: { progress: CarouselProgress }) {
  const ideas = progress.plan?.slides ?? []
  const count = Math.max(ideas.length, progress.slides.length)
  return (
    <ol className="mx-auto grid max-w-3xl grid-cols-2 gap-4 sm:grid-cols-3 sm:gap-6">
      {Array.from({ length: count }, (_, i) => {
        const slide = progress.slides[i]
        const working = isActive(progress.slideStatus[i])
        return (
          <li key={i} aria-current={working ? 'step' : undefined}>
            <p className={`mb-1.5 text-xs font-semibold tabular-nums ${working ? 'text-brand-700' : 'text-zinc-500'}`}>Slide {i + 1}</p>
            <div className={`rounded-xl ${working ? 'ring-2 ring-brand-500 ring-offset-2' : ''}`}>
              {slide ? (
                <WrittenSlot slide={slide} index={i} aspect={progress.aspect} />
              ) : (
                <div
                  style={{ aspectRatio: ASPECT_RATIO[progress.aspect] }}
                  className={`relative flex items-end overflow-hidden rounded-xl p-3 text-xs ${working ? 'bg-zinc-100 text-zinc-700' : 'border-2 border-dashed border-zinc-200 text-zinc-500'}`}
                >
                  {working && <span aria-hidden className="absolute inset-0 bg-[linear-gradient(110deg,transparent_30%,rgb(255_255_255/0.7)_50%,transparent_70%)] bg-[length:250%_100%] motion-safe:animate-shimmer" />}
                  <span className="relative line-clamp-4">{ideas[i]?.idea}</span>
                </div>
              )}
            </div>
          </li>
        )
      })}
    </ol>
  )
}

/** Before the outline: the video's cover with a scan line passing over it, while Glendy watches. */
function Reading({ progress, post }: { progress: CarouselProgress | null; post: Pick<PostSummary, 'id' | 'hasCover'> }) {
  return (
    <div className="mx-auto flex max-w-sm flex-col items-center gap-4 text-center">
      <div className="relative w-56 overflow-hidden rounded-2xl bg-zinc-900 shadow-soft">
        <Cover post={post} className="w-full opacity-90" />
        <span aria-hidden className="absolute inset-x-0 top-0 h-1/5 bg-gradient-to-b from-transparent to-brand-500/50 motion-safe:animate-scan" />
      </div>
      <p className="text-sm text-zinc-600">{progress?.facts ? 'Planning the story from what you said.' : 'Watching your video from start to finish.'}</p>
    </div>
  )
}

/** The layers of the slide Glendy wrote or rendered last, by name, back to front as it wrote them. */
function LayerFeed({ progress }: { progress: CarouselProgress | null }) {
  const at = progress?.latest ?? null
  const slide = at === null ? null : progress?.slides[at]
  return (
    <section aria-labelledby="feed-heading">
      <h2 id="feed-heading" className="text-xs font-semibold tracking-wide text-zinc-500 uppercase">
        Layers, as {siteConfig.name} adds them
      </h2>
      {slide && at !== null ? (
        <>
          <p className="mt-3 text-sm font-semibold">Slide {at + 1}</p>
          <ol key={slide.id} className="mt-2 space-y-1">
            {slide.layers.map((l, i) => (
              <li key={l.id} style={{ animationDelay: `${i * 90}ms` }} className="rounded-xl bg-zinc-50 px-3 py-2 text-sm motion-safe:animate-drop-in">
                {l.type === 'html' ? (l.role === 'person' ? `${l.name} · a spot for your photo` : l.name) : l.type === 'text' ? `Text · ${l.text}` : 'Shape'}
              </li>
            ))}
          </ol>
        </>
      ) : (
        <p className="mt-3 text-sm text-zinc-600">Each slide's layers show up here as it is designed: backgrounds, headlines and graphics, all drawn in code.</p>
      )}
    </section>
  )
}

export function Pending({ carousel, messages, post, videoLine }: PendingProps) {
  const failed = carousel.status === 'failed'
  const { navShown } = useNavSlot()
  const { progress } = carousel
  const conversation = <Conversation messages={messages} videoLine={videoLine} working={!failed} slideStatus={progress?.slideStatus} />
  return (
    <EditorPage mood={failed ? 'idle' : 'thinking'} panel={failed ? null : conversation}>
      <TopBar carousel={carousel} title={carousel.title || progress?.plan?.title || (failed ? 'Untitled carousel' : 'Writing your slides…')}>
        {!failed && (
          <>
            <span role="status" className="ml-auto rounded-full bg-brand-50 px-3 py-1 text-xs font-medium whitespace-nowrap text-brand-700">
              {chipOf(progress)}
            </span>
            <button type="button" disabled className={buttonClass('primary', 'sm')}>
              Export
            </button>
          </>
        )}
      </TopBar>
      <div className="flex min-h-0 flex-1">
        <section aria-label="Slides" className="min-w-0 flex-1 overflow-y-auto bg-zinc-50 p-4 sm:p-8">
          {failed ? (
            <div className="flex min-h-full items-center justify-center">
              <CarouselFailedCard carousel={carousel} className="max-w-md" />
            </div>
          ) : (
            <>
              <div className={`mx-auto mb-6 max-w-3xl p-4 ${CARD} ${navShown ? '' : 'lg:hidden'}`}>{conversation}</div>
              {progress?.plan ? <Slots progress={progress} /> : <Reading progress={progress} post={post} />}
              <p className="mt-8 text-center text-sm text-zinc-500">A few minutes. You can leave this page.</p>
            </>
          )}
        </section>
        {!failed && (
          <aside aria-label="Layers" className="hidden w-[340px] shrink-0 overflow-y-auto border-l border-zinc-100 p-4 lg:block">
            <LayerFeed progress={progress} />
          </aside>
        )}
      </div>
    </EditorPage>
  )
}
