// The welcome story's scenes on a desktop (docs/onboarding-story.md): the beats and parts of welcome-scenes.tsx, laid
// out on a landscape canvas as the app looks on a desktop, in its window with the sidebar beside the page.
import type { ReactNode } from 'react'
import { WeekGrid } from '#/components/calendar/views'
import { GlendyMark } from '#/components/glendy-mark'
import { BuildDemo, PickerCover } from '#/components/welcome-demo'
import { PostCard } from '#/components/post-card'
import { PLATFORM_LABEL } from '#/components/publish'
import { Button, buttonClass } from '#/components/ui'
import {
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
  SourceVideo,
  StorySlide,
  arrive,
  scratchDrafted,
  stagger,
  useBeat,
  useLook,
  useWeek,
  type StoryData,
} from '#/components/welcome-scenes'
import { AgentBrowser, AgentChat, AgentSwitcher, skinVars, useAgentJob } from '#/components/welcome-agent'
import { useI18n } from '#/i18n/react'
import { siteConfig } from '#/lib/site'
import { DEMO_NAV, SETUP_STEPS, type WelcomeScreenId } from '#/lib/welcome-story'

/** The canvas every desktop scene is laid out on, in px. */
export const DESKTOP_STAGE = { width: 800, height: 720 }
/** The agent scene's own canvas, close to the panel's shape on a 1280 by 800 screen, so its window's text is as large as the panel allows. */
const AGENT_STAGE = { width: 720, height: 736 }
/** A scene's canvas, when it is not DESKTOP_STAGE. */
export const DESKTOP_STAGE_OF: Partial<Record<WelcomeScreenId, typeof DESKTOP_STAGE>> = { agent: AGENT_STAGE }

/** The app's window: the sidebar with `at` current, and the page, 634px wide, under its `heading`. */
function AppWindow({ at, heading, children }: { at: (typeof DEMO_NAV)[number]; heading?: ReactNode; children: ReactNode }) {
  const { t } = useI18n()
  return (
    <div className="absolute inset-2 flex overflow-hidden rounded-3xl bg-white shadow-xl ring-1 ring-zinc-900/10">
      <div className="w-[150px] flex-none border-e border-zinc-200 px-2 py-4">
        <p className="px-3 pb-3 text-base font-semibold tracking-tight">{siteConfig.name}</p>
        {DEMO_NAV.map((label) => (
          <p key={label} className={`flex h-8 items-center rounded-full px-3 text-xs font-medium ${MOVE} ${label === at ? 'bg-brand-50 text-brand-700' : 'text-zinc-600'}`}>
            {t(label)}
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
  const { t } = useI18n()
  const { doc } = carousel
  const fan = doc.slides.slice(0, 3)
  return (
    <>
      <div className="absolute top-[90px] motion-safe:transition-all motion-safe:duration-700 motion-safe:ease-in-out" style={{ left: beat >= 1 ? 80 : 290 }}>
        <SourceVideo posts={posts} carousel={carousel} className="w-[220px] rounded-3xl shadow-soft" />
      </div>
      <p className={`absolute top-[262px] start-[332px] text-4xl font-semibold text-brand-600 ${arrive(beat >= 1)}`}>→</p>
      {fan.map((slide, i) => (
        <div key={slide.id} className={`absolute ${arrive(beat >= 1)}`} style={{ left: 400 + i * 32, top: 130 - i * 10, zIndex: fan.length - i, rotate: `${i * 5}deg`, ...stagger(i, 140) }}>
          <StorySlide slide={slide} aspect={doc.aspect} width={270} />
        </div>
      ))}
      <div className={`absolute top-[510px] start-[80px] w-[220px] text-center ${arrive(beat >= 2)}`}>
        <p className="text-base font-semibold">{t('welcome.video')}</p>
        <p className="text-sm text-zinc-500">{t('welcome.videoNote')}</p>
      </div>
      <div className={`absolute top-[510px] start-[400px] w-[334px] text-center ${arrive(beat >= 2)}`}>
        <p className="text-base font-semibold">{t('welcome.madeCarousel')}</p>
        <p className="text-sm text-zinc-500">{t('welcome.madeCarouselNote')}</p>
      </div>
      <div className="absolute inset-x-0 top-[606px] flex items-center justify-center gap-2">
        <GlendyMark size={80} mood={beat >= 3 ? 'happy' : 'idle'} />
        <span className={`${CHIP} text-sm ${arrive(beat >= 3)}`}>{t('welcome.twoPosts')}</span>
      </div>
    </>
  )
}

/** The creator's own agent's desktop window, doing the job from one message: the chat on the left, and on the right its browser, where the carousel fills in. */
function Agent({ carousel }: StoryData) {
  const job = useAgentJob(carousel)
  return (
    <>
      <AgentSwitcher skin={job.skin} className="inset-x-0 top-2" zoom={1.3} />
      <div className="absolute inset-x-1.5 top-[58px] bottom-2 flex overflow-hidden rounded-2xl shadow-xl ring-1 ring-zinc-900/10" style={skinVars(job.skin)}>
        <div className="w-[296px] flex-none border-e border-(--a-line)">
          <AgentChat job={job} />
        </div>
        <div className="min-w-0 flex-1">
          <AgentBrowser job={job} carousel={carousel} />
        </div>
      </div>
    </>
  )
}

const POSTS_SHOWN = 10
const POSTS_COLS = 5

/** The Posts page; the video the carousel is made from is picked and converted. */
function Posts({ posts, carousel }: StoryData) {
  const beat = useBeat(POSTS_MS)
  const { t } = useI18n()
  const shown = posts.slice(0, POSTS_SHOWN)
  const pick = Math.max(0, shown.findIndex((p) => p.id === carousel.postId))
  return (
    <AppWindow at="common.navPosts" heading={t('common.navPosts')}>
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
      <div className={`absolute bottom-6 left-1/2 -ms-[110px] w-[220px] rounded-full shadow-xl ${arrive(beat >= 3)} ${beat >= 4 ? 'scale-95' : ''}`}>
        <Button>{t('welcome.convert')}</Button>
      </div>
      <Cursor {...(beat >= 4 ? { x: 330, y: 656 } : beat >= 2 ? { x: 76 + (pick % POSTS_COLS) * 120, y: pick < POSTS_COLS ? 200 : 458 } : { x: 520, y: 420 })} press={beat >= 3} />
    </AppWindow>
  )
}

/** The draft editor designing the demo carousel, as the landing page plays it, at close to its own size. */
function Carousel({ carousel }: StoryData) {
  const { t } = useI18n()
  return (
    <div className="absolute inset-x-10 top-[110px]">
      <BuildDemo label={t('welcome.buildDemo')} carousel={carousel} compact />
    </div>
  )
}

/** The Carousels page; Create from scratch opens its dialog, and the drafted carousel arrives on the page slide by slide. */
function Scratch({ carousel }: StoryData) {
  const { t } = useI18n()
  const beat = useBeat(SCRATCH_MS)
  const { doc } = carousel
  const drafted = scratchDrafted(beat)
  return (
    <AppWindow
      at="common.navCarousels"
      heading={
        <>
          {t('common.navCarousels')}
          <ScratchButton beat={beat} />
        </>
      }
    >
      <p className={`truncate px-5 text-base font-semibold ${arrive(drafted)}`}>{carousel.title}</p>
      <ul className="mt-4 flex flex-wrap justify-center gap-x-6 gap-y-4 px-5">
        {doc.slides.slice(0, 6).map((slide, i) => (
          <li key={slide.id} className={arrive(drafted)} style={stagger(i, 120)}>
            <StorySlide slide={slide} aspect={doc.aspect} width={176} />
          </li>
        ))}
      </ul>
      <GlendyMark size={96} mood={drafted ? 'happy' : 'idle'} className="absolute bottom-5 start-[269px]" />
      {/* The page dims under the dialog, as under the app's dialogs. */}
      <div className={`absolute inset-0 bg-zinc-900/20 ${MOVE} ${beat >= 2 && !drafted ? '' : 'opacity-0'}`} />
      <ScratchDialog beat={beat} carousel={carousel} from={{ x: 330, y: -50 }} className="top-[96px] start-[98px]" zoom={1.25} />
    </AppWindow>
  )
}

/** One slide, restyled as a Carousel Style and then a Brand kit color are picked, and Uploads filling up; the sidebar moves to each page in turn. */
function Look({ posts, carousel }: StoryData) {
  const beat = useBeat(LOOK_MS)
  const { slides, look } = useLook(carousel, beat)
  return (
    <AppWindow at={beat <= 1 ? 'common.navStyles' : beat === 2 ? 'common.navBrand' : 'common.navUploads'}>
      {slides.map((slide, i) => (
        <div key={i} className={`absolute inset-x-0 top-8 flex justify-center ${MOVE} ${i === look ? '' : 'opacity-0'}`}>
          <StorySlide slide={slide} aspect={carousel.doc.aspect} width={240} />
        </div>
      ))}
      <Shelves beat={beat} posts={posts} carousel={carousel} className="top-[276px] start-[80px] w-[328px]" zoom={1.3} />
    </AppWindow>
  )
}

/** The content calendar's week; New post schedules the carousel to three accounts, and it lands on its day. */
function Calendar(data: StoryData) {
  const beat = useBeat(CALENDAR_MS)
  const { t } = useI18n()
  const { days, byDays, today, when, sent, thumb } = useWeek(data, beat)
  return (
    <AppWindow
      at="common.navCalendar"
      heading={
        <>
          {t('common.navCalendar')}
          <span className={buttonClass('primary', 'sm')}>{t('welcome.newPostButton')}</span>
        </>
      }
    >
      {/* The app's week grid is made for a wider page: it is zoomed out, and shows Monday to Friday so a day's column keeps its width. */}
      <div className="-mt-6 flex min-h-0 w-[792px] flex-1 flex-col px-[25px] pb-[25px] [&_section>button]:motion-safe:animate-drop-in [&>div]:grid-cols-5" style={{ zoom: 0.8 }}>
        <WeekGrid days={days.slice(0, 5)} posts={byDays} today={today} empty={null} onOpen={() => {}} onNew={null} thumb={thumb} />
      </div>
      <div className={`absolute inset-x-0 top-[410px] flex flex-col items-center gap-2 ${arrive(beat >= 6)}`}>
        <GlendyMark size={96} mood="happy" />
        <span className={`${CHIP} text-sm`}>{t('welcome.scheduledFor', { when })}</span>
      </div>
      {/* The page dims under the composer, as under the app's dialogs. */}
      <div className={`absolute inset-0 bg-zinc-900/20 ${MOVE} ${sent ? 'opacity-0' : ''}`} />
      <Composer beat={beat} {...data} className="top-[96px] start-[98px]" zoom={1.25} />
    </AppWindow>
  )
}

/** The onboarding steps that come next, in a row, and connecting an agent on /mcp after them. */
function Setup() {
  const beat = useBeat(SETUP_MS)
  const { t } = useI18n()
  return (
    <>
      <GlendyMark size={176} mood={beat >= SETUP_MS.length ? 'happy' : 'idle'} className="absolute top-[130px] start-[312px]" />
      <ol className="absolute inset-x-5 top-[380px] grid grid-cols-4 gap-4">
        {SETUP_STEPS.map((step, i) => (
          <li key={step} className={`flex h-[150px] flex-col justify-between rounded-3xl border border-zinc-100 bg-white p-5 shadow-soft ${arrive(beat >= i + 1)}`}>
            <span className="grid size-10 place-items-center rounded-full bg-brand-50 text-base font-semibold text-brand-700">{i + 1}</span>
            <span className="text-lg font-semibold tracking-tight">{t(step)}</span>
          </li>
        ))}
      </ol>
    </>
  )
}

export const DESKTOP_SCENES: Record<WelcomeScreenId, (data: StoryData) => ReactNode> = { promise: TwoPosts, agent: Agent, posts: Posts, carousel: Carousel, scratch: Scratch, look: Look, calendar: Calendar, setup: Setup }
