// The welcome story's scenes (docs/onboarding-story.md): the app's own components, run on made-up data
// (src/lib/welcome-story.ts) and moved through a few beats each. A scene plays once and holds its last beat; under
// reduced motion it starts there. Each is laid out on a fixed canvas that the story's stage scales to fit.
import { memo, useEffect, useState, type ReactNode } from 'react'
import { PhoneWeek } from '#/components/calendar/views'
import { CarouselSlide } from '#/components/carousel-slide'
import { GlendyMark, useReducedMotion } from '#/components/glendy-mark'
import { BuildDemo, DemoCover } from '#/components/landing-demo'
import { PlatformBadge } from '#/components/platform-badge'
import { PostCard } from '#/components/post-card'
import { PLATFORM_LABEL } from '#/components/publish'
import { Button } from '#/components/ui'
import { HANDOFF_AGENTS } from '#/lib/agent-handoff'
import { addDays, byDay, dayOf } from '#/lib/calendar'
import type { Slide } from '#/lib/carousel-doc'
import { DEMO_CAROUSEL, DEMO_POSTS, DEMO_SHOWCASE } from '#/lib/landing-demo'
import { landingCopy, siteConfig } from '#/lib/site'
import { DEMO_AGENT, DEMO_CAPTION, DEMO_KIT, DEMO_STYLES, DEMO_VIEWS, DEMO_WEEK, LOOK_SLIDES, SETUP_STEPS, type WelcomeScreenId } from '#/lib/welcome-story'

/** The canvas every scene is laid out on, in px. */
export const STAGE = { width: 360, height: 520 }

/** The beat a scene is on: it moves on after each of `ms`, and holds the last. Reduced motion starts on the last. */
function useBeat(ms: readonly number[]) {
  const still = useReducedMotion()
  const [beat, setBeat] = useState(0)
  useEffect(() => {
    if (still || beat >= ms.length) return
    const next = setTimeout(() => setBeat(beat + 1), ms[beat])
    return () => clearTimeout(next)
  }, [beat, still, ms])
  return still ? ms.length : beat
}

const MOVE = 'motion-safe:transition-all motion-safe:duration-500 motion-safe:ease-out'
/** Classes for something that arrives on a beat: it fades and settles in. */
const arrive = (on: boolean) => `${MOVE} ${on ? '' : 'translate-y-2 scale-95 opacity-0'}`
const stagger = (i: number, ms = 80) => ({ transitionDelay: `${i * ms}ms` })

const NO_PHOTO = () => ''

/** A slide of the demo carousel, drawn by the app's slide renderer. */
const DemoSlide = memo(function DemoSlide({ slide, width, className = '' }: { slide: Slide; width: number; className?: string }) {
  return (
    <div className={`overflow-hidden rounded-xl shadow-soft ring-1 ring-zinc-900/5 ${className}`} style={{ width }}>
      <CarouselSlide slide={slide} aspect={DEMO_CAROUSEL.aspect} width={width} photoSrc={NO_PHOTO} />
    </div>
  )
})

/** The demo's pointer, with a ring while it presses. */
function Cursor({ x, y, press = false, hidden = false }: { x: number; y: number; press?: boolean; hidden?: boolean }) {
  return (
    <div className={`absolute z-30 motion-safe:transition-all motion-safe:duration-700 motion-safe:ease-in-out ${hidden ? 'opacity-0' : ''}`} style={{ left: x, top: y }}>
      <span className={`absolute -top-4 -left-4 size-8 rounded-full border-2 border-brand-500 motion-safe:transition-all motion-safe:duration-300 ${press ? '' : 'scale-50 opacity-0'}`} />
      <svg width="18" height="22" viewBox="0 0 18 22" className={`fill-zinc-900 stroke-white drop-shadow motion-safe:transition-transform ${press ? 'scale-90' : ''}`}>
        <path d="M1 1v17l4.5-4.2 3 6.7 3-1.4-3-6.4H15z" strokeWidth="1.5" strokeLinejoin="round" />
      </svg>
    </div>
  )
}

const CHIP = 'rounded-full border-[1.5px] border-brand-500 bg-white px-3 py-1 text-xs font-semibold text-brand-700 shadow-soft'

const PROMISE_MS = [900, 1100, 900]

/** The video on its own, then the carousel dealt out next to it: two posts from one. */
function TwoPosts() {
  const beat = useBeat(PROMISE_MS)
  const { heroArt } = landingCopy
  return (
    <>
      <div className="absolute top-8 motion-safe:transition-all motion-safe:duration-700 motion-safe:ease-in-out" style={{ left: beat >= 1 ? 20 : 110 }}>
        <DemoCover post={DEMO_POSTS[0]} className="w-[140px] rounded-2xl shadow-soft" />
      </div>
      <p className={`absolute top-[136px] left-[166px] text-2xl font-semibold text-brand-600 ${arrive(beat >= 1)}`}>→</p>
      {[2, 1, 0].map((i) => (
        <div key={i} className={`absolute ${arrive(beat >= 1)}`} style={{ left: 198 + i * 10, top: 78 - i * 6, rotate: `${i * 5}deg`, ...stagger(2 - i, 140) }}>
          <DemoSlide slide={DEMO_CAROUSEL.slides[i]} width={132} />
        </div>
      ))}
      <div className={`absolute top-[296px] left-[20px] w-[140px] text-center ${arrive(beat >= 2)}`}>
        <p className="text-sm font-semibold">{heroArt.video}</p>
        <p className="text-xs text-zinc-500">{heroArt.videoNote}</p>
      </div>
      <div className={`absolute top-[296px] left-[184px] w-[168px] text-center ${arrive(beat >= 2)}`}>
        <p className="text-sm font-semibold">{heroArt.carousel}</p>
        <p className="text-xs text-zinc-500">{heroArt.carouselNote}</p>
      </div>
      <div className="absolute inset-x-0 top-[400px] flex items-center justify-center gap-2">
        <GlendyMark size={72} mood={beat >= 3 ? 'happy' : 'idle'} />
        <span className={`${CHIP} ${arrive(beat >= 3)}`}>One video, two posts</span>
      </div>
    </>
  )
}

const POSTS_MS = [500, 1000, 800, 900]
const POST_WIDTH = 76

/** The creator's posts with their views; one is picked and converted. */
function Posts() {
  const beat = useBeat(POSTS_MS)
  return (
    <>
      <div className="absolute top-2 left-4 flex gap-1.5">
        {(['tiktok', 'instagram', 'facebook'] as const).map((p, i) => (
          <span key={p} className={`flex h-8 items-center rounded-full px-3 text-xs font-medium ${i === 0 ? 'bg-zinc-900 text-white' : 'bg-zinc-100 text-zinc-700'}`}>
            {PLATFORM_LABEL[p]}
          </span>
        ))}
      </div>
      <ul className="absolute inset-x-4 top-[52px] bottom-0 grid grid-cols-4 content-start gap-x-2 gap-y-3 overflow-hidden mask-b-from-80%">
        {DEMO_POSTS.map((p, i) => (
          <li key={p.id} className={`relative p-1 ${arrive(beat >= 1)}`} style={stagger(i, 60)}>
            <PostCard post={p} selected={i === 1 && beat >= 3} onSelect={() => {}} cover={(c) => <DemoCover post={p} className={c} />} />
            <span className="absolute right-2.5 rounded-full bg-zinc-900/70 px-1.5 py-0.5 text-[10px] font-semibold text-white" style={{ top: ((POST_WIDTH - 8) * 16) / 9 - 18 }}>
              {DEMO_VIEWS[i]}
            </span>
          </li>
        ))}
      </ul>
      <div className={`absolute inset-x-14 bottom-5 rounded-full shadow-xl ${arrive(beat >= 3)} ${beat >= 4 ? 'scale-95' : ''}`}>
        <Button>Convert to carousel</Button>
      </div>
      <Cursor {...(beat >= 4 ? { x: 190, y: 476 } : beat >= 2 ? { x: 142, y: 130 } : { x: 300, y: 400 })} press={beat >= 3} />
    </>
  )
}

/** The draft editor designing the demo carousel, as the landing page plays it. */
function Carousel() {
  return (
    <div className="absolute inset-x-0 top-24">
      <BuildDemo label={landingCopy.heroArt.buildDemo} carousel={DEMO_SHOWCASE} compact />
    </div>
  )
}

const LOOK_MS = [900, 1100, 1100, 900]

function Shelf({ title, top, active, children }: { title: string; top: number; active: boolean; children: ReactNode }) {
  return (
    <div className={`absolute inset-x-4 h-[68px] rounded-2xl border px-3 pt-2 ${MOVE} ${active ? 'border-brand-500 bg-brand-50' : 'border-zinc-200 bg-white'}`} style={{ top }}>
      <p className="text-[11px] font-semibold text-zinc-500">{title}</p>
      <div className="mt-1 flex h-8 items-center gap-1.5">{children}</div>
    </div>
  )
}

/** One slide, restyled as a Carousel Style and then a Brand kit color are picked, and Uploads filling up. */
function Look() {
  const beat = useBeat(LOOK_MS)
  const look = Math.min(beat, LOOK_SLIDES.length - 1)
  return (
    <>
      {LOOK_SLIDES.map((slide, i) => (
        <div key={i} className={`absolute top-1 left-[85px] ${MOVE} ${i === look ? '' : 'opacity-0'}`}>
          <DemoSlide slide={slide} width={190} />
        </div>
      ))}
      <Shelf title="Carousel Styles" top={262} active={beat === 1}>
        {DEMO_STYLES.map((name, i) => (
          <span
            key={name}
            className={`rounded-full border bg-white px-2.5 py-1 text-[11px] font-medium ${MOVE} ${i === Math.min(beat, 1) ? 'border-brand-500 text-brand-700 ring-2 ring-brand-100' : 'border-zinc-200 text-zinc-700'}`}
          >
            {name}
          </span>
        ))}
      </Shelf>
      <Shelf title="Brand kit" top={340} active={beat === 2}>
        {DEMO_KIT.colors.map((color, i) => (
          <span
            key={color}
            className={`size-6 rounded-full ring-offset-2 ${MOVE} ${i === 0 && beat >= 2 ? 'ring-2 ring-brand-500' : 'ring-1 ring-zinc-900/10 ring-offset-0'}`}
            style={{ backgroundColor: color }}
          />
        ))}
        <span className="ml-1.5 rounded-full border border-zinc-200 bg-white px-2.5 py-0.5 text-xs text-zinc-800" style={{ fontFamily: DEMO_KIT.font }}>
          {DEMO_KIT.font}
        </span>
      </Shelf>
      <Shelf title="Uploads" top={418} active={beat === 3}>
        {DEMO_POSTS.slice(2, 8).map((p, i) => (
          <span key={p.id} className={`flex size-8 items-end overflow-hidden rounded-lg ${arrive(beat >= 3)}`} style={stagger(i)}>
            <DemoCover post={p} className="w-full" />
          </span>
        ))}
      </Shelf>
    </>
  )
}

const CALENDAR_MS = [700, 800, 1100, 900, 800, 700]
const WEEK = Array.from({ length: 7 }, (_, i) => addDays(dayOf(DEMO_WEEK.start), i))
const when = new Intl.DateTimeFormat('en', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(DEMO_WEEK.scheduled.createdAt)

/** The composer scheduling the carousel to three accounts, then the calendar with the post on its day. */
function Calendar() {
  const beat = useBeat(CALENDAR_MS)
  const scheduling = beat >= 3
  const sent = beat >= 5
  const posts = byDay(sent ? [...DEMO_WEEK.posted, DEMO_WEEK.scheduled] : DEMO_WEEK.posted)
  const segment = (on: boolean) => `flex-1 rounded-full py-1.5 text-center ${MOVE} ${on ? 'bg-white text-zinc-900 shadow-sm' : 'text-zinc-600'}`
  return (
    <>
      {/* The scheduled day is the calendar's "today", so the week opens on it. */}
      <div className="absolute inset-x-4 -top-1 [&_li]:motion-safe:animate-drop-in">
        <PhoneWeek days={WEEK} posts={posts} today={dayOf(DEMO_WEEK.scheduled.createdAt)} empty={null} onOpen={() => {}} />
      </div>
      <div className={`absolute inset-x-0 top-[250px] flex flex-col items-center gap-2 ${arrive(beat >= 6)}`}>
        <GlendyMark size={88} mood="happy" />
        <span className={CHIP}>Scheduled for {when}</span>
      </div>
      <div className={`absolute inset-x-6 top-[104px] space-y-2.5 rounded-3xl bg-white p-4 shadow-xl ring-1 ring-zinc-900/10 ${MOVE} ${sent ? 'translate-y-4 scale-95 opacity-0' : ''}`}>
        <p className="text-sm font-semibold">New post</p>
        <div className="flex items-center gap-3">
          <DemoSlide slide={DEMO_CAROUSEL.slides[0]} width={48} className="rounded-lg" />
          <div className="min-w-0">
            <p className="truncate text-xs font-medium">{DEMO_CAROUSEL.title}</p>
            <p className="text-[11px] text-zinc-500">Carousel · {DEMO_CAROUSEL.slides.length} slides</p>
          </div>
        </div>
        <div className="flex gap-1.5">
          {(['instagram', 'tiktok', 'facebook'] as const).map((p, i) => (
            <span
              key={p}
              className={`flex h-8 items-center gap-1.5 rounded-full border pr-2.5 pl-1 text-[11px] font-medium ${MOVE} ${beat >= 1 ? 'border-brand-500 bg-brand-50 text-brand-700' : 'border-zinc-200 text-zinc-600'}`}
              style={stagger(i, 150)}
            >
              <span className="relative size-6 rounded-full bg-linear-to-br from-amber-200 to-rose-400">
                <PlatformBadge platform={p} />
              </span>
              {PLATFORM_LABEL[p]}
            </span>
          ))}
        </div>
        <p className="h-[52px] rounded-2xl border border-zinc-200 px-3 py-2 text-[11px] leading-snug text-zinc-800">
          <span className="block motion-safe:transition-[clip-path] motion-safe:duration-1000 motion-safe:ease-linear" style={{ clipPath: beat >= 2 ? 'inset(0)' : 'inset(0 100% 0 0)' }}>
            {DEMO_CAPTION}
          </span>
        </p>
        <div className="flex items-center gap-2 text-[11px] font-medium">
          <div className="flex w-[136px] flex-none rounded-full bg-zinc-100 p-0.5">
            <span className={segment(!scheduling)}>Post now</span>
            <span className={segment(scheduling)}>Schedule</span>
          </div>
          <span className={`h-8 flex-1 rounded-full border border-zinc-200 text-center leading-8 whitespace-nowrap text-zinc-800 ${arrive(scheduling)}`}>{when}</span>
        </div>
        <div className={`motion-safe:transition-transform ${beat === 4 ? 'scale-95' : ''}`}>
          <Button>{scheduling ? 'Schedule' : 'Post now'}</Button>
        </div>
      </div>
      <Cursor
        {...(beat >= 4 ? { x: 180, y: 392 } : beat === 3 ? { x: 132, y: 336 } : beat === 2 ? { x: 170, y: 282 } : beat === 1 ? { x: 96, y: 226 } : { x: 300, y: 440 })}
        press={beat === 1 || beat === 3 || beat === 4}
        hidden={sent}
      />
    </>
  )
}

const AGENT_MS = [600, 1200, 700, 700, 700, 800]
const AGENTS = (['claude', 'chatgpt', 'claudeCode', 'codex'] as const).map((id) => HANDOFF_AGENTS[id].label)

/** The creator's own agent, connected over MCP, doing the whole job from one message. A neutral window, no real app's UI. */
function Agent() {
  const beat = useBeat(AGENT_MS)
  const done = beat >= AGENT_MS.length - 1
  return (
    <>
      <div className="absolute inset-x-0 top-1 flex justify-center gap-1.5">
        {AGENTS.map((label, i) => (
          <span key={label} className={`flex h-7 items-center rounded-full border border-zinc-200 bg-white px-2.5 text-[11px] font-medium whitespace-nowrap text-zinc-700 ${arrive(beat >= 1)}`} style={stagger(i)}>
            {label}
          </span>
        ))}
      </div>
      <GlendyMark size={56} mood={done ? 'happy' : beat >= 2 ? 'thinking' : 'idle'} className="absolute top-[22px] right-8 z-10" />
      <div className="absolute inset-x-4 top-[66px] h-[390px] overflow-hidden rounded-2xl bg-white shadow-xl ring-1 ring-zinc-900/10">
        <div className="flex h-8 items-center gap-1.5 border-b border-zinc-100 px-3">
          {[0, 1, 2].map((i) => (
            <span key={i} className="size-2 rounded-full bg-zinc-200" />
          ))}
          <span className="ml-2 text-[11px] font-medium text-zinc-500">Your agent</span>
        </div>
        <div className="flex flex-col gap-2 p-3">
          <p className={`ml-auto max-w-[236px] rounded-2xl rounded-br-md bg-zinc-100 px-3 py-2 text-xs ${arrive(beat >= 1)}`}>{DEMO_AGENT.request}</p>
          {DEMO_AGENT.tools.map((tool, i) => (
            <p key={tool} className={`flex w-fit items-center gap-1.5 rounded-full bg-brand-50 px-2.5 py-1 font-mono text-[10.5px] text-brand-700 ${arrive(beat >= i + 2)}`}>
              <svg viewBox="0 0 16 16" className="size-3 fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round]">
                <path d="m3.5 8.5 3 3 6-7" />
              </svg>
              {siteConfig.name} · {tool}
            </p>
          ))}
          <div className={`mt-1 flex items-start gap-2.5 ${arrive(done)}`}>
            <DemoSlide slide={DEMO_CAROUSEL.slides[0]} width={60} className="flex-none rounded-lg" />
            <p className="text-xs leading-relaxed text-zinc-800">{DEMO_AGENT.reply}</p>
          </div>
        </div>
        <p className="absolute inset-x-3 bottom-3 h-9 rounded-full border border-zinc-200 px-4 text-xs leading-9 text-zinc-400">Reply</p>
      </div>
    </>
  )
}

const SETUP_MS = [400, 350, 350, 500]

/** The three onboarding steps that come next. */
function Setup() {
  const beat = useBeat(SETUP_MS)
  return (
    <>
      <GlendyMark size={128} mood={beat >= SETUP_MS.length ? 'happy' : 'idle'} className="absolute top-10 left-[116px]" />
      <ol>
        {SETUP_STEPS.map((step, i) => (
          <li key={step} className={`absolute inset-x-9 flex h-14 items-center gap-3 rounded-full border border-zinc-100 bg-white px-3 shadow-soft ${arrive(beat >= i + 1)}`} style={{ top: 230 + i * 74 }}>
            <span className="grid size-8 place-items-center rounded-full bg-brand-50 text-sm font-semibold text-brand-700">{i + 1}</span>
            <span className="text-sm font-medium">{step}</span>
          </li>
        ))}
      </ol>
    </>
  )
}

export const SCENES: Record<WelcomeScreenId, () => ReactNode> = { promise: TwoPosts, posts: Posts, carousel: Carousel, look: Look, calendar: Calendar, agent: Agent, setup: Setup }
