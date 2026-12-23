// The landing page's live demos: the app's own board slots and agent pointers, run on the founder's real carousels and
// Reels (src/lib/landing-yatb.ts) and, in the feature cards, the showcase's posts and carousel (src/server/showcase/) or
// made-up ones (src/lib/landing-demo.ts), instead of a session. The board is laid out at the width the app uses and scaled to fit.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Pointer, Selection, SlideSlot } from '#/components/carousel-editor/live-slots'
import { useSize } from '#/components/carousel-editor/shared'
import { GlendyMark, useReducedMotion } from '#/components/glendy-mark'
import { PlatformBadge } from '#/components/platform-badge'
import { Button, buttonClass } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import { actorPresentation, type LiveActor } from '#/lib/agent-actor'
import type { Slide } from '#/lib/carousel-doc'
import { LANDED_LAYER_MS } from '#/lib/live-work'
import { YATB_AVATAR, YATB_HANDLE, YATB_POSTED, YATB_REELS, YATB_STYLES, YATB_TAKES, YATB_UPLOADS } from '#/lib/landing-yatb'
import { demoHeadline, heroAgents } from '#/lib/site'
import type { ShowcaseCarousel } from '#/server/showcase/carousel'

/** Lays `children` out `width` px wide (`narrow` when the room is under `at`) and scales them down to the room there is. */
function Fit({ width, narrow = width, at = 0, children }: { width: number; narrow?: number; at?: number; children: (wide: boolean) => ReactNode }) {
  const [outer, { width: room }] = useSize<HTMLDivElement>()
  const [inner, { height }] = useSize<HTMLDivElement>()
  const wide = room >= at
  const design = wide ? width : narrow
  const scale = room ? Math.min(1, room / design) : 0
  return (
    <div ref={outer} dir="ltr" className="w-full" style={{ height: height * scale }}>
      <div ref={inner} className="origin-top-left" style={{ width: design, transform: `scale(${scale})` }}>
        {children(wide)}
      </div>
    </div>
  )
}

/** Whether the element is on screen, so a demo only plays while someone can see it. */
function useOnScreen<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [shown, setShown] = useState(false)
  useEffect(() => {
    if (!ref.current) return
    // One batch can hold several entries (it settles from 21% to 37% shown in the same frame); the last is current.
    const observer = new IntersectionObserver((entries) => setShown(entries[entries.length - 1].isIntersecting), { threshold: 0.3 })
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [])
  return [ref, shown] as const
}

// Three of the MCP clients the editor knows by name, each with the color and label it gets there (src/lib/agent-actor.ts).
const AGENTS: LiveActor[] = ['Claude', 'ChatGPT', 'Cursor'].map((clientName) => ({ kind: 'mcp', clientName }))
// How long an agent stays on a slide it finished before it moves to the next free one.
const REST_MS = 1400
const BOARD_SLIDES = 6

type Take = { name: string; doc: ShowcaseCarousel['doc']; photoSrc?: (photoId: string) => string }

/**
 * The hero: a board with a carousel a row, with Claude, ChatGPT and Cursor all designing every row at once, each with
 * its own pointer, the way agents connected over MCP show in the editor. It plays while on
 * screen; under reduced motion each pointer rests on a slide's last layer.
 */
export function AgentBoard({ label, takes }: { label: string; takes: Take[] }) {
  const [ref, shown] = useOnScreen<HTMLDivElement>()
  return (
    <div ref={ref} role="img" aria-label={label} className="w-full">
      <Fit width={1360} narrow={640} at={600}>
        {(wide) => (
          <div aria-hidden className="overflow-hidden rounded-3xl border border-zinc-200 bg-white text-start shadow-soft">
            <div className="space-y-7 bg-[radial-gradient(var(--color-zinc-300)_1px,transparent_1px)] bg-size-[18px_18px] p-8">
              {takes.map((take, row) => {
                const slides = take.doc.slides.slice(0, wide ? BOARD_SLIDES : 3)
                // Each row starts with a different agent first, and leaves at least one slide free to move to.
                const agents = [...AGENTS.slice(row % AGENTS.length), ...AGENTS.slice(0, row % AGENTS.length)].slice(0, slides.length - 1)
                return <TakeRow key={`${take.name}-${slides.length}`} take={take} slides={slides} agents={agents} row={row} shown={shown} />
              })}
            </div>
          </div>
        )}
      </Fit>
    </div>
  )
}

/** One take on the board: its agents each draw a slide layer by layer, rest, then start on the next slide nobody is on. */
function TakeRow({ take, slides, agents, row, shown }: { take: Take; slides: Slide[]; agents: LiveActor[]; row: number; shown: boolean }) {
  const { t } = useI18n()
  // The slide each agent is on, how many it has started, so its slot draws afresh each time, and when, set a layer
  // back so each slide starts with its background drawn instead of an empty dark frame. Rows start a slide and a layer apart so they don't move in step.
  const [on, setOn] = useState(() => agents.map((_, i) => ({ slide: (Math.floor((i * slides.length) / agents.length) + row) % slides.length, started: 0, at: Date.now() - LANDED_LAYER_MS * (1 + row) })))
  // A slot reports a finished slide more than once (again when it scrolls back on screen); each start moves on once.
  const rested = useRef(agents.map(() => -1))
  function rest(agent: number, started: number) {
    if (rested.current[agent] >= started) return
    rested.current[agent] = started
    setTimeout(() => {
      setOn((all) => {
        const taken = new Set(all.map((a) => a.slide))
        let next = all[agent].slide
        do next = (next + 1) % slides.length
        while (taken.has(next))
        return all.map((a, i) => (i === agent ? { slide: next, started: a.started + 1, at: Date.now() - LANDED_LAYER_MS } : a))
      })
    }, REST_MS)
  }
  return (
    <section>
      <div className="mb-2.5 flex items-center gap-2.5">
        {take.name && <h3 lang="en" className="text-sm font-semibold text-zinc-700">{take.name}</h3>}
        <ul className="flex gap-1.5">
          {agents.map((actor) => {
            const style = actorPresentation(actor)
            return (
              <li key={style.id} className={`rounded-full ${style.bg} px-2.5 py-1 text-xs font-bold text-white`}>
                {style.label}
              </li>
            )
          })}
        </ul>
      </div>
      <ol className={`grid gap-5 ${slides.length > 3 ? 'grid-cols-6' : 'grid-cols-3'}`}>
        {slides.map((slide, i) => {
          const agent = on.findIndex((a) => a.slide === i)
          const style = agent < 0 ? null : actorPresentation(agents[agent])
          return (
            <li key={slide.id}>
              <p className="mb-1.5 text-xs font-semibold text-zinc-500 tabular-nums">{t('landing.boardSlide', { number: i + 1 })}</p>
              <div className={`rounded-xl ${style ? `ring-2 ring-offset-2 ${style.ring}` : ''}`}>
                <SlideSlot
                  key={agent < 0 ? slide.id : `${slide.id}-${agent}-${on[agent].started}`}
                  slide={slide}
                  under={null}
                  preview={agent >= 0}
                  work={agent >= 0 && shown ? 'build' : null}
                  label={t('landing.boardSlide', { number: i + 1 })}
                  aspect={take.doc.aspect}
                  photoSrc={take.photoSrc ?? (() => '')}
                  actor={agent < 0 ? undefined : agents[agent]}
                  startedAt={agent < 0 ? undefined : on[agent].at}
                  onDrawn={agent < 0 ? undefined : () => rest(agent, on[agent].started)}
                />
              </div>
            </li>
          )
        })}
      </ol>
    </section>
  )
}

// Each agent's brand color; the rest are black brands. Logos: LobeHub icons (MIT), marks of their owners.
export const AGENT_BG: Record<string, string> = { claude: 'bg-claude', gemini: 'bg-gemini', muse: 'bg-muse' }

/** Step 1: rows of the AI apps glendy works with drifting past, and over them the server URL with Copy URL. */
export function ConnectDemo({ label, endpoint }: { label: string; endpoint: string }) {
  const [copied, setCopied] = useState(false)
  const { t } = useI18n()
  const agents = heroAgents
  const row = (shift: number, reverse: boolean) => {
    const order = [...agents.slice(shift), ...agents.slice(0, shift)]
    return (
      // The padding is room for the tiles' shadows, which the row would clip.
      <div dir="ltr" className="-mb-5 overflow-hidden mask-x-from-85% mask-x-to-100% pb-5">
        {/* Twice over, so the marquee loops without a seam. */}
        <div className={`flex w-max gap-3 motion-safe:animate-marquee sm:gap-4 lg:gap-5 ${reverse ? '[animation-direction:reverse]' : ''}`}>
          {[...order, ...order, ...order, ...order].map((name, i) => {
            const id = name.toLowerCase()
            return (
              <div key={i} className={`grid size-14 shrink-0 place-items-center rounded-2xl shadow-[0_8px_20px_-8px_rgb(0_0_0/0.4)] sm:size-[4.5rem] sm:rounded-[1.25rem] lg:size-24 lg:rounded-[1.6rem] ${AGENT_BG[id] ?? 'bg-zinc-950'}`}>
                <img src={`/agents/${id}.svg`} alt="" className="size-8 sm:size-10 lg:size-14" />
              </div>
            )
          })}
        </div>
      </div>
    )
  }
  return (
    <div role="group" aria-label={label} className="relative grid w-full content-center gap-4 sm:gap-5">
      <div aria-hidden className="contents">
        {row(1, true)}
        {row(0, false)}
        {row(3, true)}
        {row(5, false)}
        {row(4, true)}
      </div>
      <div className="absolute inset-0 grid place-items-center px-2">
        <div className="flex max-w-full items-center gap-2 rounded-3xl bg-white p-1.5 shadow-[0_24px_60px_-16px_rgb(30_60_160/0.45)] sm:gap-3 sm:p-3 lg:gap-4 lg:p-4">
          <GlendyMark size={56} mood="happy" className="shrink-0 max-sm:hidden" />
          <div className="flex min-w-0 items-center gap-2 rounded-full bg-zinc-100 py-1.5 pe-1.5 ps-3 max-sm:flex-col max-sm:rounded-2xl max-sm:p-2 sm:gap-3 sm:ps-4 lg:ps-5">
            <span className="min-w-0 font-mono text-xs max-sm:px-2 max-sm:pt-1 sm:truncate sm:text-sm lg:text-base" data-testid="mcp-endpoint-url">
              {endpoint}
            </span>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="w-auto! shrink-0 bg-white! max-sm:w-full!"
              onClick={() => void navigator.clipboard.writeText(endpoint).then(() => setCopied(true), () => undefined)}
            >
              {copied ? t('common.copied') : t('landing.connectCopyUrl')}
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}

/** A slide on the board with you editing it: your pointer and selection on its top layer, as the editor shows a person. */
const YOU = actorPresentation({ kind: 'web' })
const CLAUDE = actorPresentation({ kind: 'mcp', clientName: 'Claude' })
const GLIDE = 'motion-safe:transition-all motion-safe:duration-700 motion-safe:ease-[cubic-bezier(0.65,0,0.35,1)]'
// Boxes on the slide as [left, top, width, height] in percent.
type Box = [number, number, number, number]
const at = ([l, t, w, h]: Box) => ({ left: `${l}%`, top: `${t}%`, width: `${w}%`, height: `${h}%` })
const tipOf = ([l, t, w, h]: Box) => ({ left: `${l + w}%`, top: `${t + h}%` })
const HEAD: Box = [8, 10, 84, 30]
const PHOTO: Box[] = [[8, 46, 84, 46], [8, 52, 84, 42]]

/**
 * One slide beside Claude's chat. You ask for a punchier headline and Claude's pointer rewrites it on your board; then
 * you move the photo and Claude says it saw. Under reduced motion it holds the last state.
 */
export function BoardDemo() {
  const { t } = useI18n()
  const [ref, shown] = useOnScreen<HTMLDivElement>()
  // 0 you ask · 1 Claude edits the board · 2 you move the photo · 3 Claude saw it
  const step = useTick(4, 2300, shown, 3)
  const photo = PHOTO[step >= 2 ? 1 : 0]
  const fade = (on: boolean) => `${GLIDE} ${on ? 'opacity-100' : 'opacity-0'}`
  return (
    <div ref={ref} role="img" aria-label={t('landing.sharedBoardDemo')} className="flex w-full items-start justify-center gap-2">
      <div aria-hidden dir="ltr" className="relative z-10 mt-2 aspect-[4/5] w-32 shrink-0 rounded-xl bg-white shadow-soft ring-1 ring-zinc-900/5">
        <div lang="en" className="absolute text-[11px] leading-tight font-extrabold tracking-tight" style={at(HEAD)}>
          <p className="text-[6px] font-bold tracking-[0.2em] text-brand-600">{demoHeadline.kicker}</p>
          {step >= 1 ? (
            <>
              {demoHeadline.after[0]} <span className="text-brand-600">{demoHeadline.after[1]}</span>
            </>
          ) : (
            demoHeadline.before
          )}
        </div>
        <img src={YATB_UPLOADS[1]} alt="" className={`absolute rounded-lg object-cover ${GLIDE}`} style={at(photo)} />
        <Selection actorStyle={CLAUDE} className={fade(step === 1)} style={at(HEAD)} />
        <Selection actorStyle={YOU} className={fade(step === 2)} style={at(photo)} />
        <Pointer named actorStyle={CLAUDE} mood="idle" className={`absolute ${GLIDE}`} style={tipOf(step === 1 ? [8, 10, 42, 30] : [4, 30, 20, 10])} />
        <Pointer named actorStyle={YOU} mood="idle" className={`absolute ${GLIDE}`} style={tipOf(step >= 2 ? [8, 52, 42, 21] : [6, 88, 20, 6])} />
      </div>
      <div aria-hidden className="mt-16 w-36 shrink-0 space-y-1.5 rounded-2xl bg-white p-2.5 text-[10px] leading-snug shadow-soft ring-1 ring-zinc-200">
        <p className="flex items-center gap-1.5 border-b border-zinc-100 pb-1.5 font-semibold">
          <span className="grid size-4 place-items-center rounded bg-claude">
            <img src="/agents/claude.svg" alt="" className="size-2.5" />
          </span>
          {'Claude'}
        </p>
        <p className="ms-auto w-fit max-w-[90%] rounded-xl bg-zinc-100 px-2 py-1">{t('landing.sharedBoardAsk')}</p>
        <p className={`flex items-center gap-1 rounded-lg border border-zinc-200 px-1.5 py-1 ${fade(step >= 1)}`}>
          <GlendyMark size={12} animated={false} />
          <span className="truncate text-zinc-500">{'update_frame'}</span>
          <span className="ms-auto font-semibold text-emerald-600">✓</span>
        </p>
        <p className={`w-fit max-w-[95%] rounded-xl px-2 py-1 ring-1 ring-zinc-200 ${fade(step === 3)}`}>{t('landing.sharedBoardSaw')}</p>
      </div>
    </div>
  )
}

/** Uploads with three picked for a carousel, numbered in the order picked, and the tray's button. */
export function UploadsDemo() {
  const { t } = useI18n()
  const picked = [2, 0, 4]
  return (
    <div aria-hidden className="w-full max-w-52">
      <ul className="grid grid-cols-3 gap-2">
        {YATB_UPLOADS.map((src, i) => {
          const n = picked.indexOf(i) + 1
          return (
            <li key={src} className={`relative overflow-hidden rounded-2xl ${n ? 'ring-3 ring-brand-500' : ''}`}>
              <img src={src} alt="" loading="lazy" width={360} height={640} className="aspect-[9/16] w-full object-cover" />
              <span className={`absolute top-1.5 start-1.5 flex size-6 items-center justify-center rounded-full text-xs font-semibold shadow-sm ${n ? 'bg-brand-600 text-white' : 'bg-white/90 ring-1 ring-zinc-300'}`}>{n || ''}</span>
            </li>
          )
        })}
      </ul>
      <span className={`${buttonClass('primary', 'sm')} mt-3 w-full`}>{t('landing.uploadsMake', { number: picked.length })}</span>
    </div>
  )
}

function Commenter({ name }: { name: string }) {
  return <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-zinc-100 text-[10px] font-bold text-zinc-500 uppercase">{name[0]}</span>
}

function Me({ size }: { size: string }) {
  return (
    <span className="relative shrink-0">
      <img src={YATB_AVATAR} alt="" className={`${size} rounded-full object-cover object-[50%_70%]`} />
      <PlatformBadge platform="instagram" />
    </span>
  )
}

/**
 * Comment auto-replies, coming soon: a phone with the founder's post asking for a keyword. Someone comments it, the
 * account replies, and the DM drops in. Under reduced motion it holds the last state.
 */
export function RepliesDemo() {
  const { t, rich } = useI18n()
  const [ref, shown] = useOnScreen<HTMLDivElement>()
  // 0 the post · 1 the keyword comment · 2 the reply · 3 the DM · 4 a beat on the DM before it starts again
  const step = Math.min(useTick(5, 1600, shown, 3), 3)
  const keyword = 'SKILL'
  return (
    <div ref={ref} role="img" aria-label={t('landing.repliesDemo')} className="mx-auto w-60 shrink-0">
      <div aria-hidden className="relative aspect-[9/19.5] overflow-hidden rounded-[2.5rem] border-[7px] border-zinc-900 bg-white text-[11px] leading-snug text-zinc-700 shadow-soft">
        <span className="absolute top-2 left-1/2 z-20 h-5 w-20 -translate-x-1/2 rounded-full bg-zinc-900" />
        <div className={`absolute inset-x-2 top-9 z-10 flex items-center gap-2 rounded-2xl bg-white/95 p-2 shadow-lg ring-1 ring-zinc-200 transition-all duration-500 ease-[cubic-bezier(0.34,1.56,0.64,1)] ${step === 3 ? 'translate-y-0 opacity-100' : '-translate-y-28 opacity-0'}`}>
          <Me size="size-7" />
          <div className="min-w-0">
            <p className="font-semibold text-zinc-900">{YATB_HANDLE}</p>
            <p className="truncate">{t('landing.repliesDm')}</p>
          </div>
        </div>
        <div className="flex items-center gap-2 px-3 pt-10 pb-2">
          <Me size="size-6" />
          <span className="font-semibold text-zinc-900">{YATB_HANDLE}</span>
        </div>
        <img src={YATB_POSTED[0]} alt="" className="aspect-square w-full object-cover object-top" />
        <div className="space-y-2.5 p-3">
          <p>
            <b className="text-zinc-900">{YATB_HANDLE}</b> {rich('landing.repliesCaption', { keyword, b: (words) => <b className="text-zinc-900">{words}</b> })}
          </p>
          <p className="flex gap-2">
            <Commenter name="maya" />
            <span className="pt-0.5">
              <b className="text-zinc-900">{'devwithmaya'}</b> {t('landing.repliesComment')}
            </span>
          </p>
          {step >= 1 && (
            <p className="flex gap-2 motion-safe:animate-drop-in">
              <Commenter name="sam" />
              <span className="pt-0.5">
                <b className="text-zinc-900">{'shipfast.sam'}</b> <span className="rounded bg-brand-100 px-1 font-semibold text-brand-700">{keyword}</span>
              </span>
            </p>
          )}
          {step >= 2 && (
            <p className="ms-8 flex gap-2 motion-safe:animate-drop-in">
              <Me size="size-5" />
              <span>
                <b className="text-zinc-900">{YATB_HANDLE}</b> {t('landing.repliesReply')}
              </span>
            </p>
          )}
        </div>
      </div>
    </div>
  )
}

/** Three of the starter styles every brand gets, as their first slides, fanned out. */
export function StylesDemo() {
  const covers = ['editorial-spotlight', 'clean-breakdown', 'scrapbook-editorial'].map((slug) => `/starter-styles/${slug}/slide-01.jpg`)
  const fan = ['-rotate-6 translate-y-3', 'z-10', 'rotate-6 translate-y-3']
  return (
    <div aria-hidden className="flex w-full max-w-72 justify-center">
      {covers.map((src, i) => (
        <img key={src} src={src} alt="" loading="lazy" width={1080} height={1350} className={`-mx-3 aspect-[4/5] w-1/3 rounded-xl object-cover shadow-soft ring-4 ring-white ${fan[i]}`} />
      ))}
    </div>
  )
}

/**
 * Counts 0..count-1 every `ms` while the demo is on screen, so a demo steps through its states. Under reduced motion it
 * holds on `still`.
 */
function useTick(count: number, ms: number, shown: boolean, still: number) {
  const reduced = useReducedMotion()
  const [i, setI] = useState(0)
  useEffect(() => {
    if (!shown || reduced) return
    const id = setInterval(() => setI((x) => (x + 1) % count), ms)
    return () => clearInterval(id)
  }, [count, ms, shown, reduced])
  return reduced ? still : i
}

function Tick() {
  return (
    <span className="grid size-7 shrink-0 place-items-center rounded-full bg-brand-600 text-white shadow">
      <svg viewBox="0 0 16 16" className="size-3.5 fill-none stroke-current stroke-[2.5] [stroke-linecap:round] [stroke-linejoin:round]">
        <path d="m3.5 8.5 3 3 6-7" />
      </svg>
    </span>
  )
}

/** Step 2: Start from scratch, then the creator's videos, one picked at a time, and the button that makes a carousel. */
export function PickDemo({ label }: { label: string }) {
  const { t } = useI18n()
  const [ref, shown] = useOnScreen<HTMLDivElement>()
  const picked = useTick(YATB_REELS.length, 1800, shown, 2)
  return (
    <div ref={ref} role="img" aria-label={label} className="w-full max-w-xl">
      <div aria-hidden>
        <div className="grid grid-cols-4 gap-2 sm:gap-3">
          <div className="grid aspect-[9/16] place-items-center rounded-2xl border-2 border-dashed border-zinc-300 bg-zinc-50 p-1 text-center text-xs font-semibold text-zinc-600 sm:text-sm">
            <span>
              <span className="mx-auto mb-2 grid size-8 place-items-center rounded-full bg-white text-xl shadow-sm sm:size-10 sm:text-2xl">+</span>
              {t('landing.pickScratch')}
            </span>
          </div>
          {YATB_REELS.map((src, i) => (
            <div key={src} className={`relative rounded-2xl transition ${i === picked ? 'ring-4 ring-brand-500 ring-offset-2' : ''}`}>
              <img src={src} alt="" loading="lazy" width={360} height={640} className="aspect-[9/16] w-full rounded-2xl object-cover" />
              {i === picked && <span className="absolute top-1.5 start-1.5"><Tick /></span>}
            </div>
          ))}
        </div>
        <span className={`${buttonClass('primary')} mt-4 w-full sm:mt-5`}>{t('landing.pickMake')}</span>
      </div>
    </div>
  )
}

/** Step 3: the style library, the creator's own style first, each with its first slides, one picked at a time. */
export function StyleDemo({ label }: { label: string }) {
  const { t } = useI18n()
  const [ref, shown] = useOnScreen<HTMLDivElement>()
  const at = useTick(YATB_STYLES.length, 1800, shown, 0)
  return (
    <div ref={ref} role="img" aria-label={label} className="w-full max-w-xl">
      <ul aria-hidden className="space-y-2 sm:space-y-2.5">
        {YATB_STYLES.map((style, i) => (
          <li key={style.title} className={`flex items-center gap-3 rounded-2xl bg-white p-2 pe-3 transition sm:gap-4 sm:p-2.5 sm:pe-4 ${i === at ? 'shadow-[0_16px_40px_-16px_rgb(30_60_160/0.45)] ring-2 ring-brand-500' : 'ring-1 ring-zinc-200'}`}>
            <span className="flex shrink-0 gap-1 sm:gap-1.5">
              {style.slides.map((src) => (
                <img key={src} src={src} alt="" loading="lazy" width={1080} height={1350} className="aspect-[4/5] w-9 rounded-md object-cover sm:w-12" />
              ))}
            </span>
            <span className="min-w-0 flex-1 truncate text-sm font-semibold sm:text-base">
              {style.title}
              {style.mine && <span className="ms-2 rounded-full bg-brand-50 px-2 py-0.5 text-xs font-semibold text-brand-700">{t('landing.styleYours')}</span>}
            </span>
            {i === at ? <Tick /> : <span className="block size-7 shrink-0 rounded-full ring-1 ring-zinc-300" />}
          </li>
        ))}
      </ul>
    </div>
  )
}

const ASKS = ['landing.buildAsk1', 'landing.buildAsk2', 'landing.buildAsk3', 'landing.buildAsk4', 'landing.buildAsk5', 'landing.buildAsk6', 'landing.buildAsk7'] as const

/** Step 4: the board building Part 1, as asks come in from one AI agent after another. */
export function BuildDemo({ label }: { label: string }) {
  const [ref, shown] = useOnScreen<HTMLDivElement>()
  const { t } = useI18n()
  const agents = heroAgents
  const at = useTick(ASKS.length, 2600, shown, 0)
  const agent = agents[at % agents.length]
  const id = agent.toLowerCase()
  return (
    <div ref={ref} className="relative w-full min-w-0 pb-10">
      <AgentBoard label={label} takes={[{ ...YATB_TAKES[0], name: '' }]} />
      <div aria-hidden className="absolute inset-x-0 bottom-0 flex justify-center px-2">
        <div className="flex w-full max-w-md items-center gap-3 rounded-full bg-white py-2 pe-2 ps-2.5 shadow-[0_24px_60px_-16px_rgb(0_0_0/0.35)] ring-1 ring-zinc-200">
          <span key={id} className={`grid size-8 shrink-0 place-items-center rounded-full motion-safe:animate-flyout-in ${AGENT_BG[id] ?? 'bg-zinc-950'}`}>
            <img src={`/agents/${id}.svg`} alt="" className="size-4" />
          </span>
          <span key={at} className="min-w-0 flex-1 truncate text-sm motion-safe:animate-flyout-in">{t(ASKS[at])}</span>
          <span className="grid size-8 shrink-0 place-items-center rounded-full bg-zinc-900 text-white">↑</span>
        </div>
      </div>
    </div>
  )
}

const SHARE_ACCOUNTS = [
  { platform: 'instagram', name: YATB_HANDLE, soon: false },
  { platform: 'facebook', name: 'Your Average Tech Bro', soon: false },
  { platform: 'tiktok', name: YATB_HANDLE, soon: true },
] as const
const SHARE_DAYS = ['landing.shareMon', 'landing.shareTue', 'landing.shareWed', 'landing.shareThu', 'landing.shareFri'] as const

/**
 * Step 5: Part 1 as a post beside the share card. Instagram and Facebook are picked and TikTok says Soon; it posts now,
 * then schedules for Tuesday, each time saying what happened.
 */
export function ShareDemo({ label }: { label: string }) {
  const { t } = useI18n()
  const [ref, shown] = useOnScreen<HTMLDivElement>()
  // 0 Post now picked · 1 posted · 2 Schedule picked · 3 scheduled
  const phase = useTick(4, 2000, shown, 3)
  const slide = useTick(YATB_POSTED.length, 1500, shown, 0)
  const later = phase >= 2
  const done = phase % 2 === 1
  return (
    <div ref={ref} role="img" aria-label={label} className="flex w-full justify-center">
      <div aria-hidden className="flex items-center">
        <div dir="ltr" className="w-60 shrink-0 -rotate-3 overflow-hidden rounded-3xl border border-zinc-200 bg-white shadow-[0_24px_60px_-20px_rgb(0_0_0/0.3)] max-md:hidden">
          <p className="flex items-center gap-2 px-3 py-2.5 text-xs font-semibold">
            <img src={YATB_AVATAR} alt="" className="size-6 rounded-full object-cover object-[50%_70%]" />
            {YATB_HANDLE}
          </p>
          <div className="overflow-hidden">
            <div className="flex transition-transform duration-500" style={{ transform: `translateX(-${slide * 100}%)` }}>
              {YATB_POSTED.map((src) => (
                <img key={src} src={src} alt="" loading="lazy" width={540} height={675} className="aspect-[4/5] w-full shrink-0 object-cover" />
              ))}
            </div>
          </div>
          <p className="flex justify-center gap-1 py-2.5">
            {YATB_POSTED.map((src, i) => <span key={src} className={`size-1 rounded-full ${i === slide ? 'bg-brand-600' : 'bg-zinc-300'}`} />)}
          </p>
        </div>
        <div className="relative z-10 w-80 max-w-full rounded-3xl border border-zinc-200 bg-white p-4 shadow-[0_24px_60px_-20px_rgb(30_60_160/0.4)] sm:p-5 md:-ms-10">
          <p className="text-sm font-semibold text-zinc-500">{t('landing.sharePostTo')}</p>
          <ul className="mt-2.5 space-y-2">
            {SHARE_ACCOUNTS.map((a) => (
              <li key={a.platform} className={`flex items-center gap-3 rounded-2xl bg-zinc-50 p-2 pe-3 ${a.soon ? 'opacity-60' : ''}`}>
                <span className="relative shrink-0">
                  <img src={YATB_AVATAR} alt="" className={`size-9 rounded-full object-cover object-[50%_70%] ${a.soon ? 'grayscale' : ''}`} />
                  <PlatformBadge platform={a.platform} />
                </span>
                <span className="min-w-0 flex-1 truncate text-sm font-semibold">{a.name}</span>
                {a.soon ? <span className="shrink-0 rounded-full bg-zinc-200 px-2 py-0.5 text-xs font-semibold text-zinc-600">{t('common.soon')}</span> : <Tick />}
              </li>
            ))}
          </ul>
          <p className="mt-4 grid grid-cols-2 rounded-full bg-zinc-100 p-1 text-sm font-semibold">
            {[t('landing.shareNow'), t('landing.shareLater')].map((option, i) => (
              <span key={option} className={`rounded-full py-1.5 text-center transition ${later === (i === 1) ? 'bg-white text-zinc-900 shadow-sm' : 'text-zinc-500'}`}>{option}</span>
            ))}
          </p>
          <div className={`grid transition-all duration-500 ${later ? 'mt-3 grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'}`}>
            <div className="overflow-hidden">
              <p className="flex gap-1.5">
                {SHARE_DAYS.map((d) => (
                  <span key={d} className={`flex-1 rounded-xl py-2 text-center text-xs font-semibold ${d === 'landing.shareTue' ? 'bg-brand-600 text-white' : 'bg-zinc-50 text-zinc-500'}`}>{t(d)}</span>
                ))}
              </p>
              <p className="mt-2 rounded-xl bg-zinc-50 py-2 text-center text-sm font-semibold tabular-nums">{t('landing.shareTime')}</p>
            </div>
          </div>
          <div className="relative mt-4 h-11">
            <span className={`${buttonClass('primary')} absolute inset-0 w-full transition duration-300 ${done ? 'scale-95 opacity-0' : ''}`}>{t(later ? 'landing.shareSchedule' : 'landing.shareNow')}</span>
            <span className={`absolute inset-0 flex items-center justify-center rounded-full bg-emerald-50 px-3 text-center text-sm font-semibold text-emerald-700 transition duration-300 ${done ? '' : 'scale-95 opacity-0'}`}>
              {/* Says the last outcome while it fades out, not the next one. */}
              ✓ {t(phase === 3 || phase === 0 ? 'landing.shareScheduled' : 'landing.sharePosted')}
            </span>
          </div>
        </div>
      </div>
    </div>
  )
}
