// The welcome story's scenes on a desktop (docs/onboarding-story.md): the beats and parts of welcome-scenes.tsx, laid
// out on a landscape canvas as the app looks on a desktop, in its window with the sidebar beside the page.
import type { ReactNode } from 'react'
import { WeekGrid } from '#/components/calendar/views'
import { GlendyMark } from '#/components/glendy-mark'
import { BuildDemo, PickerCover } from '#/components/landing-demo'
import { PostCard } from '#/components/post-card'
import { PLATFORM_LABEL } from '#/components/publish'
import { Button, buttonClass } from '#/components/ui'
import {
  AGENT_MS,
  AgentPills,
  AgentThread,
  CALENDAR_MS,
  CHIP,
  Composer,
  Cursor,
  LOOK_MS,
  MOVE,
  POSTS_MS,
  PROMISE_MS,
  SCRATCH_MS,
  SETUP_MS,
  ScratchButton,
  ScratchDialog,
  Shelves,
  SourceCover,
  StorySlide,
  agentDone,
  arrive,
  scratchDrafted,
  stagger,
  useBeat,
  useLook,
  useWeek,
  type StoryData,
} from '#/components/welcome-scenes'
import { landingCopy, siteConfig } from '#/lib/site'
import { DEMO_NAV, SETUP_STEPS, type WelcomeScreenId } from '#/lib/welcome-story'

/** The canvas every desktop scene is laid out on, in px. */
export const DESKTOP_STAGE = { width: 800, height: 720 }

/** The app's window: the sidebar with `at` current, and the page, 634px wide, under its `heading`. */
function AppWindow({ at, heading, children }: { at: (typeof DEMO_NAV)[number]; heading?: ReactNode; children: ReactNode }) {
  return (
    <div className="absolute inset-2 flex overflow-hidden rounded-3xl bg-white shadow-xl ring-1 ring-zinc-900/10">
      <div className="w-[150px] flex-none border-r border-zinc-200 px-2 py-4">
        <p className="px-3 pb-3 text-base font-semibold tracking-tight">{siteConfig.name}</p>
        {DEMO_NAV.map((label) => (
          <p key={label} className={`flex h-8 items-center rounded-full px-3 text-xs font-medium ${MOVE} ${label === at ? 'bg-brand-50 text-brand-700' : 'text-zinc-600'}`}>
            {label}
          </p>
        ))}
      </div>
      <div className="relative flex min-w-0 flex-1 flex-col">
        {heading && <div className="flex h-[68px] flex-none items-center justify-between px-5 text-lg font-semibold tracking-tight">{heading}</div>}
        {children}
      </div>
    </div>
  )
}

/** The video on its own, then the carousel dealt out next to it: two posts from one. */
function TwoPosts({ posts, carousel }: StoryData) {
  const beat = useBeat(PROMISE_MS)
  const { heroArt } = landingCopy
  const { doc } = carousel
  const fan = doc.slides.slice(0, 3)
  return (
    <>
      <div className="absolute top-[90px] motion-safe:transition-all motion-safe:duration-700 motion-safe:ease-in-out" style={{ left: beat >= 1 ? 80 : 290 }}>
        <SourceCover posts={posts} carousel={carousel} className="w-[220px] rounded-3xl shadow-soft" />
      </div>
      <p className={`absolute top-[262px] left-[332px] text-4xl font-semibold text-brand-600 ${arrive(beat >= 1)}`}>→</p>
      {fan.map((slide, i) => (
        <div key={slide.id} className={`absolute ${arrive(beat >= 1)}`} style={{ left: 400 + i * 32, top: 130 - i * 10, zIndex: fan.length - i, rotate: `${i * 5}deg`, ...stagger(i, 140) }}>
          <StorySlide slide={slide} aspect={doc.aspect} width={270} />
        </div>
      ))}
      <div className={`absolute top-[510px] left-[80px] w-[220px] text-center ${arrive(beat >= 2)}`}>
        <p className="text-base font-semibold">{heroArt.video}</p>
        <p className="text-sm text-zinc-500">{heroArt.videoNote}</p>
      </div>
      <div className={`absolute top-[510px] left-[400px] w-[334px] text-center ${arrive(beat >= 2)}`}>
        <p className="text-base font-semibold">{heroArt.carousel}</p>
        <p className="text-sm text-zinc-500">{heroArt.carouselNote}</p>
      </div>
      <div className="absolute inset-x-0 top-[606px] flex items-center justify-center gap-2">
        <GlendyMark size={80} mood={beat >= 3 ? 'happy' : 'idle'} />
        <span className={`${CHIP} text-sm ${arrive(beat >= 3)}`}>One video, two posts</span>
      </div>
    </>
  )
}

/** The creator's own agent in a desktop chat window, doing the whole job from one message. A neutral window, no real app's UI. */
function Agent({ carousel }: StoryData) {
  const beat = useBeat(AGENT_MS)
  return (
    <>
      <AgentPills beat={beat} className="inset-x-0 top-9" zoom={1.5} />
      <GlendyMark size={84} mood={agentDone(beat) ? 'happy' : beat >= 2 ? 'thinking' : 'idle'} className="absolute top-[82px] right-[76px] z-10" />
      <div className="absolute inset-x-[60px] top-[130px] h-[540px] overflow-hidden rounded-3xl bg-white shadow-xl ring-1 ring-zinc-900/10">
        <div className="flex h-11 items-center gap-2 border-b border-zinc-100 px-4">
          {[0, 1, 2].map((i) => (
            <span key={i} className="size-3 rounded-full bg-zinc-200" />
          ))}
          <span className="ml-2 text-sm font-medium text-zinc-500">Your agent</span>
        </div>
        <div className="mx-auto w-[620px] pt-3">
          <AgentThread beat={beat} carousel={carousel} zoom={1.5} />
        </div>
        <p className="absolute inset-x-10 bottom-5 h-12 rounded-full border border-zinc-200 px-5 text-sm leading-[3rem] text-zinc-400">Reply</p>
      </div>
    </>
  )
}

const POSTS_SHOWN = 10
const POSTS_COLS = 5

/** The Posts page; the video the carousel is made from is picked and converted. */
function Posts({ posts, carousel }: StoryData) {
  const beat = useBeat(POSTS_MS)
  const shown = posts.slice(0, POSTS_SHOWN)
  const pick = Math.max(0, shown.findIndex((p) => p.id === carousel.postId))
  return (
    <AppWindow at="Posts" heading="Posts">
      <div className="flex gap-1.5 px-5">
        {(['tiktok', 'instagram', 'facebook'] as const).map((p) => (
          <span key={p} className={`flex h-8 items-center rounded-full px-3 text-xs font-medium ${p === shown[0]?.platform ? 'bg-zinc-900 text-white' : 'bg-zinc-100 text-zinc-700'}`}>
            {PLATFORM_LABEL[p]}
          </span>
        ))}
      </div>
      <ul className="mx-4 mt-3 grid min-h-0 flex-1 grid-cols-5 content-start gap-x-2 gap-y-3 overflow-hidden mask-b-from-85% [&_p]:text-xs">
        {shown.map((p, i) => (
          <li key={p.id} className={`p-1 ${arrive(beat >= 1)}`} style={stagger(i, 60)}>
            <PostCard post={p} selected={i === pick && beat >= 3} onSelect={() => {}} cover={(c) => <PickerCover post={p} className={c} />} />
          </li>
        ))}
      </ul>
      <div className={`absolute bottom-6 left-1/2 -ml-[110px] w-[220px] rounded-full shadow-xl ${arrive(beat >= 3)} ${beat >= 4 ? 'scale-95' : ''}`}>
        <Button>Convert to carousel</Button>
      </div>
      <Cursor {...(beat >= 4 ? { x: 330, y: 656 } : beat >= 2 ? { x: 76 + (pick % POSTS_COLS) * 120, y: pick < POSTS_COLS ? 200 : 458 } : { x: 520, y: 420 })} press={beat >= 3} />
    </AppWindow>
  )
}

/** The draft editor designing the demo carousel, as the landing page plays it, at close to its own size. */
function Carousel({ carousel }: StoryData) {
  return (
    <div className="absolute inset-x-10 top-[110px]">
      <BuildDemo label={landingCopy.heroArt.buildDemo} carousel={carousel} compact />
    </div>
  )
}

/** The Carousels page; Create from scratch opens its dialog, and the drafted carousel arrives on the page slide by slide. */
function Scratch({ carousel }: StoryData) {
  const beat = useBeat(SCRATCH_MS)
  const { doc } = carousel
  const drafted = scratchDrafted(beat)
  return (
    <AppWindow
      at="Carousels"
      heading={
        <>
          Carousels
          <ScratchButton beat={beat} />
        </>
      }
    >
      <p className={`truncate px-5 text-base font-semibold ${arrive(drafted)}`}>{carousel.title}</p>
      <ul className="mt-4 grid grid-cols-3 justify-items-center gap-y-4 px-5">
        {doc.slides.slice(0, 6).map((slide, i) => (
          <li key={slide.id} className={arrive(drafted)} style={stagger(i, 120)}>
            <StorySlide slide={slide} aspect={doc.aspect} width={176} />
          </li>
        ))}
      </ul>
      <GlendyMark size={96} mood={drafted ? 'happy' : 'idle'} className="absolute bottom-5 left-[269px]" />
      {/* The page dims under the dialog, as under the app's dialogs. */}
      <div className={`absolute inset-0 bg-zinc-900/20 ${MOVE} ${beat >= 2 && !drafted ? '' : 'opacity-0'}`} />
      <ScratchDialog beat={beat} carousel={carousel} from={{ x: 330, y: -50 }} className="top-[96px] left-[98px]" zoom={1.25} />
    </AppWindow>
  )
}

/** One slide, restyled as a Carousel Style and then a Brand kit color are picked, and Uploads filling up; the sidebar moves to each page in turn. */
function Look({ posts, carousel }: StoryData) {
  const beat = useBeat(LOOK_MS)
  const { slides, look } = useLook(carousel, beat)
  return (
    <AppWindow at={beat <= 1 ? 'Carousel Styles' : beat === 2 ? 'Brand kit' : 'Uploads'}>
      {slides.map((slide, i) => (
        <div key={i} className={`absolute inset-x-0 top-8 flex justify-center ${MOVE} ${i === look ? '' : 'opacity-0'}`}>
          <StorySlide slide={slide} aspect={carousel.doc.aspect} width={240} />
        </div>
      ))}
      <Shelves beat={beat} posts={posts} carousel={carousel} className="top-[276px] left-[80px] w-[328px]" zoom={1.3} />
    </AppWindow>
  )
}

/** The content calendar's week; New post schedules the carousel to three accounts, and it lands on its day. */
function Calendar(data: StoryData) {
  const beat = useBeat(CALENDAR_MS)
  const { days, byDays, today, when, sent } = useWeek(data, beat)
  return (
    <AppWindow
      at="Content calendar"
      heading={
        <>
          Content calendar
          <span className={buttonClass('primary', 'sm')}>+ New post</span>
        </>
      }
    >
      {/* The app's week grid is made for a wider page: it is zoomed out, and shows Monday to Friday so a day's column keeps its width. */}
      <div className="-mt-6 flex min-h-0 w-[792px] flex-1 flex-col px-[25px] pb-[25px] [&_section>button]:motion-safe:animate-drop-in [&>div]:grid-cols-5" style={{ zoom: 0.8 }}>
        <WeekGrid days={days.slice(0, 5)} posts={byDays} today={today} empty={null} onOpen={() => {}} onNew={null} />
      </div>
      <div className={`absolute inset-x-0 top-[410px] flex flex-col items-center gap-2 ${arrive(beat >= 6)}`}>
        <GlendyMark size={96} mood="happy" />
        <span className={`${CHIP} text-sm`}>Scheduled for {when}</span>
      </div>
      {/* The page dims under the composer, as under the app's dialogs. */}
      <div className={`absolute inset-0 bg-zinc-900/20 ${MOVE} ${sent ? 'opacity-0' : ''}`} />
      <Composer beat={beat} {...data} className="top-[96px] left-[98px]" zoom={1.25} />
    </AppWindow>
  )
}

/** The onboarding steps that come next, in a row, and connecting an agent on /mcp after them. */
function Setup() {
  const beat = useBeat(SETUP_MS)
  return (
    <>
      <GlendyMark size={176} mood={beat >= SETUP_MS.length ? 'happy' : 'idle'} className="absolute top-[130px] left-[312px]" />
      <ol className="absolute inset-x-5 top-[380px] grid grid-cols-4 gap-4">
        {SETUP_STEPS.map((step, i) => (
          <li key={step} className={`flex h-[150px] flex-col justify-between rounded-3xl border border-zinc-100 bg-white p-5 shadow-soft ${arrive(beat >= i + 1)}`}>
            <span className="grid size-10 place-items-center rounded-full bg-brand-50 text-base font-semibold text-brand-700">{i + 1}</span>
            <span className="text-lg font-semibold tracking-tight">{step}</span>
          </li>
        ))}
      </ol>
    </>
  )
}

export const DESKTOP_SCENES: Record<WelcomeScreenId, (data: StoryData) => ReactNode> = { promise: TwoPosts, agent: Agent, posts: Posts, carousel: Carousel, scratch: Scratch, look: Look, calendar: Calendar, setup: Setup }
