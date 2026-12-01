// The editor while the draft is written, or after it failed (docs/design/carousel-editor.md, "States and failures"):
// Glendy's steps live from carousel.progress, the slides filling in as each is built, and the layers it adds.
import { useId } from 'react'
import { useNavSlot } from '#/components/app-nav'
import { CarouselFailedCard, duration } from '#/components/carousel'
import { CarouselSlide, photoUrl } from '#/components/carousel-slide'
import { CARD, buttonClass } from '#/components/ui'
import type { CarouselProgress } from '#/lib/carousel'
import type { Slide } from '#/lib/carousel-doc'
import type { CarouselView } from '#/server/carousel/carousels'
import { EditorPage, TopBar } from './chrome'
import { useSize, useSource } from './shared'

type PendingProps = {
  carousel: CarouselView
  /** "My video · TikTok · 0:48", in the request. */
  videoLine: string
}

type Step = { key: 'watch' | 'style' | 'outline' | 'build'; label: string; detail: string | null; state: 'done' | 'active' | 'todo' }

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/** What Glendy has done and is doing, from the progress. The first step not done is the one under way. */
function stepsOf(progress: CarouselProgress | null): Step[] {
  const { phase = 'reading', facts = null, plan = null, slides = [] } = progress ?? {}
  const n = plan?.beats.length ?? 0
  const building = plan?.beats[slides.length]
  const steps: Omit<Step, 'state'>[] = [
    { key: 'watch', label: 'Watch the whole video', detail: facts && `${duration(facts.durationMs)} · ${plural(facts.words, 'word')}` },
    ...(facts?.styleTitle ? [{ key: 'style' as const, label: `Read your style, ${facts.styleTitle}`, detail: plural(facts.references, 'reference') }] : []),
    { key: 'outline', label: 'Write the outline', detail: plan && plural(n, 'slide') },
    { key: 'build', label: building ? `Build slide ${slides.length + 1} of ${n}` : plan ? `Build ${plural(n, 'slide')}` : 'Build your slides', detail: building?.text ?? null },
  ]
  const done = { watch: Boolean(facts), style: phase !== 'reading', outline: Boolean(plan), build: plan !== null && slides.length >= n }
  const active = steps.findIndex((s) => !done[s.key])
  return steps.map((s, i) => ({ ...s, state: done[s.key] ? 'done' : i === active ? 'active' : 'todo' }))
}

const CHIP: Record<Step['key'], string> = { watch: 'Watching your video', style: 'Reading your style', outline: 'Writing the outline', build: 'Building' }

function chipOf(progress: CarouselProgress | null, steps: Step[]) {
  const active = steps.find((s) => s.state === 'active')
  if (!active) return 'Saving your draft'
  const n = progress?.plan?.beats.length
  return active.key === 'build' && n ? `Building · ${(progress?.slides.length ?? 0) + 1} of ${n}` : CHIP[active.key]
}

function StepIcon({ state }: { state: Step['state'] }) {
  if (state === 'done')
    return (
      <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-emerald-50 text-emerald-700">
        <svg viewBox="0 0 16 16" className="size-3.5 fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round]"><path d="m3.5 8.5 3 3 6-7" /></svg>
      </span>
    )
  if (state === 'active') return <span className="size-6 shrink-0 rounded-full border-2 border-brand-100 border-t-brand-600 motion-safe:animate-spin" />
  return <span className="size-6 shrink-0 rounded-full border-2 border-zinc-200" />
}

/** The request, the steps and, once planned, the outline. Glendy's panel on desktop, a card above the slides below it. */
function Steps({ carousel, videoLine }: PendingProps) {
  const { progress } = carousel
  const steps = stepsOf(progress)
  const plan = progress?.plan
  const built = progress?.slides.length ?? 0
  const outline = useId()
  return (
    <div className="space-y-5">
      <div className="rounded-2xl bg-zinc-50 p-4">
        <p className="text-xs font-semibold tracking-wide text-zinc-500 uppercase">Your request</p>
        <p className="mt-1 text-sm">Turn this video into a carousel{progress?.facts?.styleTitle && ` in ${progress.facts.styleTitle}`}.</p>
        <p className="mt-0.5 truncate text-xs text-zinc-500">{videoLine}</p>
      </div>
      <ol aria-label="Progress" aria-live="polite" className="space-y-3">
        {steps.map((s) => (
          <li key={s.key} aria-current={s.state === 'active' ? 'step' : undefined} className="flex gap-3">
            <StepIcon state={s.state} />
            <span className="min-w-0 pt-0.5 text-sm">
              <span className={s.state === 'active' ? 'font-semibold' : s.state === 'todo' ? 'text-zinc-500' : ''}>{s.label}</span>
              {s.detail && <span className="mt-0.5 block truncate text-xs text-zinc-500">{s.detail}</span>}
            </span>
          </li>
        ))}
      </ol>
      {plan && (
        <section aria-labelledby={outline} className={`p-4 ${CARD}`}>
          <h2 id={outline} className="text-sm font-semibold">
            Outline
          </h2>
          <ol className="mt-2 space-y-2">
            {plan.beats.map((beat, i) => (
              <li key={i} className="flex gap-2.5 text-sm">
                <span
                  aria-hidden
                  className={`mt-1.5 size-2 shrink-0 rounded-full ${i < built ? 'bg-emerald-500' : i === built ? 'bg-brand-500 motion-safe:animate-pulse' : 'border border-zinc-300'}`}
                />
                <span className={i > built ? 'text-zinc-500' : ''}>
                  <span className="sr-only">{i < built ? 'Built: ' : i === built ? 'Building: ' : 'To do: '}</span>
                  {beat.text}
                </span>
              </li>
            ))}
          </ol>
        </section>
      )}
    </div>
  )
}

// shortcut: the page draws 4:5, the shape every draft the app starts is written in; carry the shape in the progress
// when a client starts drafts in another.
const ASPECT = '4:5'

/** A built slide, drawn by the one renderer, its layers dropping in one after another. */
function BuiltSlot({ slide, index }: { slide: Slide; index: number }) {
  const { conversionId } = useSource()
  const [ref, { width }] = useSize<HTMLDivElement>()
  return (
    <div
      ref={ref}
      aria-label={`Slide ${index + 1}`}
      role="img"
      className="aspect-[4/5] overflow-hidden rounded-xl shadow-soft motion-safe:[&_[data-layer-box]]:animate-drop-in [&_[data-layer-box]]:[animation-delay:calc(var(--i)*90ms)]"
    >
      {width > 0 && <CarouselSlide slide={slide} aspect={ASPECT} width={width} photoSrc={(id) => photoUrl(conversionId, id)} />}
    </div>
  )
}

function Slots({ progress }: { progress: CarouselProgress }) {
  const beats = progress.plan?.beats ?? []
  const built = progress.slides.length
  return (
    <ol className="mx-auto grid max-w-3xl grid-cols-2 gap-4 sm:grid-cols-3 sm:gap-6">
      {beats.map((beat, i) => (
        <li key={i}>
          <p className={`mb-1.5 text-xs font-semibold tabular-nums ${i === built ? 'text-brand-700' : 'text-zinc-500'}`}>Slide {i + 1}</p>
          {i < built ? (
            <BuiltSlot slide={progress.slides[i]} index={i} />
          ) : (
            <div
              className={`relative flex aspect-[4/5] items-end overflow-hidden rounded-xl p-3 text-xs ${i === built ? 'bg-zinc-100 text-zinc-700 ring-2 ring-brand-500' : 'border-2 border-dashed border-zinc-200 text-zinc-500'}`}
            >
              {i === built && <span aria-hidden className="absolute inset-0 bg-[linear-gradient(110deg,transparent_30%,rgb(255_255_255/0.7)_50%,transparent_70%)] bg-[length:250%_100%] motion-safe:animate-shimmer" />}
              <span className="relative line-clamp-4">{beat.text}</span>
            </div>
          )}
        </li>
      ))}
    </ol>
  )
}

/** Before the outline: the video's storyboard with a scan line passing over it, while Glendy watches. */
function Reading({ progress }: { progress: CarouselProgress | null }) {
  const { conversionId, sheets } = useSource()
  const sheet = sheets[0]
  const watching = !progress?.facts
  return (
    <div className="mx-auto flex max-w-sm flex-col items-center gap-4 text-center">
      <div className="relative w-full overflow-hidden rounded-2xl bg-zinc-900 shadow-soft" style={sheet && { aspectRatio: `${sheet.columns * sheet.tileWidth} / ${sheet.rows * sheet.tileHeight}` }}>
        {sheet && <img src={`/api/conversions/${conversionId}/storyboards/${sheet.sheet}`} alt="" className="size-full object-cover opacity-80" />}
        <span aria-hidden className="absolute inset-x-0 top-0 h-1/5 bg-gradient-to-b from-transparent to-brand-500/50 motion-safe:animate-scan" />
      </div>
      <p className="text-sm text-zinc-600">{watching ? 'Watching your video from start to finish.' : 'Writing the outline from what you said.'}</p>
    </div>
  )
}

/** The layers of the slide Glendy built last, by name, in the order it added them. */
function LayerFeed({ progress }: { progress: CarouselProgress | null }) {
  const slides = progress?.slides ?? []
  const last = slides.at(-1)
  return (
    <section aria-labelledby="feed-heading">
      <h2 id="feed-heading" className="text-xs font-semibold tracking-wide text-zinc-500 uppercase">
        Layers, as Glendy adds them
      </h2>
      {last ? (
        <>
          <p className="mt-3 text-sm font-semibold">Slide {slides.length}</p>
          <ol key={last.id} className="mt-2 space-y-1">
            {last.layers.map((l, i) => (
              <li key={l.id} style={{ animationDelay: `${i * 90}ms` }} className="rounded-xl bg-zinc-50 px-3 py-2 text-sm motion-safe:animate-drop-in">
                {l.type === 'html' ? l.name : l.type === 'text' ? `Text · ${l.text}` : 'Shape'}
              </li>
            ))}
            {last.photo && <li className="px-3 py-2 text-sm text-zinc-500">Photo · {duration(last.photo.timeMs)}</li>}
          </ol>
        </>
      ) : (
        <p className="mt-3 text-sm text-zinc-600">Each slide's layers show up here as it is built: backgrounds, headlines, graphics.</p>
      )}
    </section>
  )
}

export function Pending({ carousel, videoLine }: PendingProps) {
  const failed = carousel.status === 'failed'
  const { navShown } = useNavSlot()
  const { progress } = carousel
  const steps = stepsOf(progress)
  return (
    <EditorPage mood={failed ? 'idle' : 'thinking'} panel={failed ? null : <Steps carousel={carousel} videoLine={videoLine} />}>
      <TopBar carousel={carousel} title={carousel.title || progress?.plan?.title || (failed ? 'Untitled carousel' : 'Writing your slides…')}>
        {!failed && (
          <>
            <span role="status" className="ml-auto rounded-full bg-brand-50 px-3 py-1 text-xs font-medium whitespace-nowrap text-brand-700">
              {chipOf(progress, steps)}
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
              <div className={`mx-auto mb-6 max-w-3xl p-4 ${CARD} ${navShown ? '' : 'lg:hidden'}`}>
                <Steps carousel={carousel} videoLine={videoLine} />
              </div>
              {progress?.plan ? <Slots progress={progress} /> : <Reading progress={progress} />}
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
