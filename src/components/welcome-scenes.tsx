// The welcome story's scenes (docs/onboarding-story.md): the app's own components, run on the showcase's real posts and
// carousel as the landing page's demos are (the snapshot of them without a showcase), and moved through a few beats each. A scene plays once and holds its last beat; under
// reduced motion it starts there. Each is laid out on a fixed canvas that the story's stage scales to fit. These are the
// phone's; welcome-scenes-desktop.tsx lays the same beats and parts out for a desktop.
import { memo, useEffect, useMemo, useState, type ReactNode } from 'react'
import { PhoneWeek, kindText, type DrawThumb } from '#/components/calendar/views'
import { Cover } from '#/components/carousel'
import { PhoneCarousel } from '#/components/carousel-editor/feed-preview'
import { CarouselSlide } from '#/components/carousel-slide'
import { GlendyMark, useReducedMotion } from '#/components/glendy-mark'
import { BuildDemo, DemoSlide, LoopVideo, PickerCover, type PickerPost } from '#/components/welcome-demo'
import { PlatformBadge } from '#/components/platform-badge'
import { PostCard } from '#/components/post-card'
import { PLATFORM_LABEL } from '#/components/publish'
import { Button, buttonClass } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import type { I18n } from '#/i18n/translate'
import { addDays, byDay, dayOf } from '#/lib/calendar'
import { ASPECT_RATIO, type Aspect, type Slide } from '#/lib/carousel-doc'
import { coverSrc, demoPhotoSrc } from '#/lib/landing-demo'
import { YATB_HANDLE, YATB_TAKES, YATB_VIDEO } from '#/lib/landing-yatb'
import { AgentBrowser, AgentChat, AgentSwitcher, skinVars, useAgentJob } from '#/components/welcome-agent'
import { DEMO_KIT, DEMO_STYLES, SETUP_STEPS, demoWeek, lookSlideOf, lookSlides, type WelcomeScreenId } from '#/lib/welcome-story'
import type { ShowcaseCarousel } from '#/server/showcase/carousel'

/** What the scenes show: the showcase's posts and carousel, or the snapshot of them (pickerPosts, DEMO_SHOWCASE). */
export type StoryData = { posts: PickerPost[]; carousel: ShowcaseCarousel }

/** The canvas every phone scene is laid out on, in px. */
export const STAGE = { width: 360, height: 520 }

/** The beat a scene is on: it moves on after each of `ms`, and holds the last. Reduced motion starts on the last. */
export function useBeat(ms: readonly number[]) {
  const still = useReducedMotion()
  const [beat, setBeat] = useState(0)
  useEffect(() => {
    if (still || beat >= ms.length) return
    const next = setTimeout(() => setBeat(beat + 1), ms[beat])
    return () => clearTimeout(next)
  }, [beat, still, ms])
  return still ? ms.length : beat
}

export const MOVE = 'motion-safe:transition-all motion-safe:duration-500 motion-safe:ease-out'
/** Classes for something that arrives on a beat: it fades and settles in. */
export const arrive = (on: boolean) => `${MOVE} ${on ? '' : 'translate-y-2 scale-95 opacity-0'}`
export const stagger = (i: number, ms = 80) => ({ transitionDelay: `${i * ms}ms` })

/** A slide drawn by the app's slide renderer, `width` wide at 4:5 and no taller than that for a taller aspect. */
export const StorySlide = memo(function StorySlide({ slide, aspect, width, className = '' }: { slide: Slide; aspect: Aspect; width: number; className?: string }) {
  const fit = Math.min(width, (width / ASPECT_RATIO['4:5']) * ASPECT_RATIO[aspect])
  return (
    <div className={`overflow-hidden rounded-xl shadow-soft ring-1 ring-zinc-900/5 ${className}`} style={{ width: fit }}>
      <CarouselSlide slide={slide} aspect={aspect} width={fit} photoSrc={demoPhotoSrc} />
    </div>
  )
})

/** The video the carousel was made from: its post when listed, else the showcase's cover of it, else the newest post. */
export function SourceCover({ posts, carousel, className }: StoryData & { className: string }) {
  const post = posts.find((p) => p.id === carousel.postId)
  if (!post && carousel.video.hasCover) return <Cover post={{ id: carousel.postId, hasCover: true }} src={coverSrc(carousel.postId)} className={className} />
  return <PickerCover post={post ?? posts[0]} className={className} />
}

/** The TikTok that the first screen's carousel was made from, playing muted with no controls. */
export function PromiseVideo({ className }: { className: string }) {
  return (
    <div className={`aspect-[9/16] overflow-hidden bg-zinc-900 ${className}`}>
      <LoopVideo {...YATB_VIDEO} bare className="size-full object-cover" />
    </div>
  )
}

/** The carousel made from it, as exported, in the phone that Share previews a post in. The user can swipe it once it has arrived. */
export function PromisePhone({ on, arrows, className }: { on: boolean; arrows?: boolean; className: string }) {
  const { doc, photoSrc } = YATB_TAKES[0]
  return (
    <div inert={!on} className={arrive(on)}>
      <PhoneCarousel slides={doc.slides} aspect={doc.aspect} platform="instagram" account={YATB_HANDLE} photoSrc={photoSrc} arrows={arrows} className={className} />
    </div>
  )
}

/** The demo's pointer, with a ring while it presses. */
export function Cursor({ x, y, press = false, hidden = false }: { x: number; y: number; press?: boolean; hidden?: boolean }) {
  return (
    <div className={`absolute z-30 motion-safe:transition-all motion-safe:duration-700 motion-safe:ease-in-out ${hidden ? 'opacity-0' : ''}`} style={{ left: x, top: y }}>
      <span className={`absolute -top-4 -start-4 size-8 rounded-full border-2 border-brand-500 motion-safe:transition-all motion-safe:duration-300 ${press ? '' : 'scale-50 opacity-0'}`} />
      <svg width="18" height="22" viewBox="0 0 18 22" className={`fill-zinc-900 stroke-white drop-shadow motion-safe:transition-transform ${press ? 'scale-90' : ''}`}>
        <path d="M1 1v17l4.5-4.2 3 6.7 3-1.4-3-6.4H15z" strokeWidth="1.5" strokeLinejoin="round" />
      </svg>
    </div>
  )
}

export const CHIP = 'rounded-full border-[1.5px] border-brand-500 bg-white px-3 py-1 text-xs font-semibold text-brand-700 shadow-soft'

export const PROMISE_MS = [900, 1100, 900]

/** The video on its own, then the carousel next to it in a phone to swipe: two posts from one. */
function TwoPosts() {
  const beat = useBeat(PROMISE_MS)
  const { t } = useI18n()
  return (
    <>
      <div className="absolute top-[60px] motion-safe:transition-all motion-safe:duration-700 motion-safe:ease-in-out" style={{ left: beat >= 1 ? 12 : 116 }}>
        <PromiseVideo className="w-[128px] rounded-2xl shadow-soft" />
      </div>
      <p className={`absolute top-[156px] start-[146px] text-2xl font-semibold text-brand-600 ${arrive(beat >= 1)}`}>→</p>
      <div className="absolute top-0 start-[176px]">
        <PromisePhone on={beat >= 1} arrows={false} className="w-[176px]" />
      </div>
      <div className={`absolute top-[380px] start-[2px] w-[148px] text-center ${arrive(beat >= 2)}`}>
        <p className="text-sm font-semibold">{t('welcome.video')}</p>
        <p className="text-xs text-zinc-500">{t('welcome.videoNote')}</p>
      </div>
      <div className={`absolute top-[380px] start-[166px] w-[194px] text-center ${arrive(beat >= 2)}`}>
        <p className="text-sm font-semibold">{t('welcome.madeCarousel')}</p>
        <p className="text-xs text-zinc-500">{t('welcome.madeCarouselNote')}</p>
      </div>
      <div className="absolute inset-x-0 top-[438px] flex items-center justify-center gap-2">
        <GlendyMark size={64} mood={beat >= 3 ? 'happy' : 'idle'} />
        <span className={`${CHIP} ${arrive(beat >= 3)}`}>{t('welcome.twoPosts')}</span>
      </div>
    </>
  )
}

export const POSTS_MS = [500, 1000, 800, 900]

const POSTS_SHOWN = 8

/** The creator's posts; the video the carousel is made from is picked and converted. */
function Posts({ posts, carousel }: StoryData) {
  const beat = useBeat(POSTS_MS)
  const { t } = useI18n()
  const shown = posts.slice(0, POSTS_SHOWN)
  const pick = Math.max(0, shown.findIndex((p) => p.id === carousel.postId))
  return (
    <>
      <div className="absolute top-2 start-4 flex gap-1.5">
        {(['tiktok', 'instagram', 'facebook'] as const).map((p) => (
          <span key={p} className={`flex h-8 items-center rounded-full px-3 text-xs font-medium ${p === shown[0]?.platform ? 'bg-zinc-900 text-white' : 'bg-zinc-100 text-zinc-700'}`}>
            {PLATFORM_LABEL[p]}
          </span>
        ))}
      </div>
      <ul className="absolute inset-x-4 top-[52px] bottom-0 grid grid-cols-4 content-start gap-x-2 gap-y-3 overflow-hidden mask-b-from-80%">
        {shown.map((p, i) => (
          <li key={p.id} className={`p-1 ${arrive(beat >= 1)}`} style={stagger(i, 60)}>
            <PostCard post={p} selected={i === pick && beat >= 3} onSelect={() => {}} cover={(c) => <PickerCover post={p} className={c} />} />
          </li>
        ))}
      </ul>
      <div className={`absolute inset-x-14 bottom-5 rounded-full shadow-xl ${arrive(beat >= 3)} ${beat >= 4 ? 'scale-95' : ''}`}>
        <Button>{t('welcome.convert')}</Button>
      </div>
      <Cursor {...(beat >= 4 ? { x: 190, y: 476 } : beat >= 2 ? { x: 58 + (pick % 4) * 84, y: pick < 4 ? 130 : 320 } : { x: 300, y: 400 })} press={beat >= 3} />
    </>
  )
}

/** The draft editor designing the demo carousel, as the landing page plays it. */
function Carousel({ carousel }: StoryData) {
  const { t } = useI18n()
  return (
    <div className="absolute inset-x-0 top-24">
      <BuildDemo label={t('welcome.buildDemo')} carousel={carousel} compact />
    </div>
  )
}

export const SCRATCH_MS = [600, 500, 700, 500, 1000, 700]
export const scratchDrafted = (beat: number) => beat >= SCRATCH_MS.length

/** The style names the scenes list: the carousel's own, then the made-up ones. */
const stylesOf = (carousel: ShowcaseCarousel, t: I18n['t']) => [carousel.styleTitle ?? t('welcome.yourStyle'), ...DEMO_STYLES.map((key) => t(key))]

/** The Carousels page's Create from scratch button, pressed on its beat. */
export function ScratchButton({ beat }: { beat: number }) {
  const { t } = useI18n()
  return (
    <span className={`${buttonClass('primary', 'sm')} ${beat === 1 ? 'scale-95' : ''}`}>
      <svg aria-hidden viewBox="0 0 16 16" className="size-4 fill-none stroke-current stroke-2 [stroke-linecap:round]">
        <path d="M8 3v10M3 8h10" />
      </svg>
      {t('welcome.createFromScratch')}
    </span>
  )
}

/**
 * The Create from scratch dialog, 312px wide, and the cursor that works it: it presses the page's button at `from`
 * (measured from the dialog's corner), picks a style, types a topic and starts the draft. `className` places it.
 */
export function ScratchDialog({ beat, carousel, from, className, zoom }: { beat: number; carousel: ShowcaseCarousel; from: { x: number; y: number }; className: string; zoom?: number }) {
  const { t } = useI18n()
  const { slides } = useLook(carousel, 0)
  const styled = beat >= 3
  const options = [{ label: t('welcome.blank'), detail: t('welcome.blankDetail'), slide: null }, ...stylesOf(carousel, t).map((label, i) => ({ label, detail: null, slide: slides[i] }))]
  return (
    <div className={`absolute w-[312px] ${className}`} style={{ zoom }}>
      <div className={`space-y-2.5 rounded-3xl bg-white p-4 shadow-xl ring-1 ring-zinc-900/10 ${arrive(beat >= 2 && !scratchDrafted(beat))}`}>
        <p className="flex items-center justify-between text-sm font-semibold">
          {t('welcome.createFromScratch')}
          <span className="text-base leading-none font-normal text-zinc-400">×</span>
        </p>
        <div>
          <p className="mb-1 text-[11px] font-medium text-zinc-700">{t('welcome.style')}</p>
          <ul className="rounded-2xl border border-zinc-200 p-1">
            {options.map((o, i) => (
              <li key={o.label} className={`flex h-9 items-center gap-2 rounded-xl px-2 ${MOVE} ${i === (styled ? 1 : 0) ? 'bg-brand-50 text-brand-700' : 'text-zinc-800'}`}>
                {o.slide ? <StorySlide slide={o.slide} aspect={carousel.doc.aspect} width={24} className="flex-none rounded-[5px]!" /> : <span className="h-[30px] w-6 flex-none rounded-[5px] border border-dashed border-zinc-300 bg-white" />}
                <span className="min-w-0 truncate text-xs font-medium">{o.label}</span>
                {o.detail && <span className="truncate text-[11px] text-zinc-500">{o.detail}</span>}
              </li>
            ))}
          </ul>
        </div>
        <div className={arrive(styled)}>
          <p className="mb-1 text-[11px] font-medium text-zinc-700">{t('welcome.topic')}</p>
          <p className="h-9 rounded-full border border-zinc-200 px-3 text-[11px] leading-9 text-zinc-800">
            <span className="block truncate motion-safe:transition-[clip-path] motion-safe:duration-1000 motion-safe:ease-linear" style={{ clipPath: beat >= 4 ? 'inset(0)' : 'inset(0 100% 0 0)' }}>
              {t('welcome.demoTopic')}
            </span>
          </p>
        </div>
        <div className="flex gap-2">
          <Button className={`motion-safe:transition-transform ${beat === 5 ? 'scale-95' : ''}`}>{t(styled ? 'welcome.draftWith' : 'welcome.startBlank')}</Button>
          {styled && <span className={`${buttonClass('secondary')} flex-none`}>{t('welcome.startBlank')}</span>}
        </div>
      </div>
      <Cursor {...(beat >= 4 ? { x: 142, y: 306 } : beat >= 2 ? { x: 150, y: 124 } : beat === 1 ? from : { x: from.x - 60, y: from.y + 160 })} press={beat === 1 || beat === 3 || beat === 5} hidden={scratchDrafted(beat)} />
    </div>
  )
}

/** The Carousels page: Create from scratch opens its dialog, and the carousel Glendy drafts for the topic arrives slide by slide. */
function Scratch({ carousel }: StoryData) {
  const { t } = useI18n()
  const beat = useBeat(SCRATCH_MS)
  const { doc } = carousel
  const drafted = scratchDrafted(beat)
  return (
    <>
      <div className="absolute inset-x-4 top-2 flex items-center justify-between">
        <p className="text-lg font-semibold tracking-tight">{t('common.navCarousels')}</p>
        <ScratchButton beat={beat} />
      </div>
      <p className={`absolute inset-x-4 top-[58px] truncate text-sm font-semibold ${arrive(drafted)}`}>{carousel.title}</p>
      <ul className="absolute inset-x-4 top-[88px] flex flex-wrap justify-center gap-2.5">
        {doc.slides.slice(0, 6).map((slide, i) => (
          <li key={slide.id} className={arrive(drafted)} style={stagger(i, 120)}>
            <StorySlide slide={slide} aspect={doc.aspect} width={102} />
          </li>
        ))}
      </ul>
      <GlendyMark size={80} mood={drafted ? 'happy' : 'idle'} className="absolute top-[434px] start-[140px]" />
      <ScratchDialog beat={beat} carousel={carousel} from={{ x: 241, y: -48 }} className="top-[70px] start-6" />
    </>
  )
}

export const LOOK_MS = [900, 1100, 1100, 900]

function Shelf({ title, active, children }: { title: string; active: boolean; children: ReactNode }) {
  return (
    <div className={`h-[68px] rounded-2xl border px-3 pt-2 ${MOVE} ${active ? 'border-brand-500 bg-brand-50' : 'border-zinc-200 bg-white'}`}>
      <p className="text-[11px] font-semibold text-zinc-500">{title}</p>
      <div className="mt-1 flex h-8 items-center gap-1.5">{children}</div>
    </div>
  )
}

/** The look scene's three shelves: Carousel Styles, the Brand kit and Uploads, each lit on its beat. `className` places them; `zoom` draws them larger on the desktop canvas. */
export function Shelves({ beat, posts, carousel, className, zoom }: StoryData & { beat: number; className: string; zoom?: number }) {
  const { t } = useI18n()
  const styles = stylesOf(carousel, t)
  return (
    <div className={`absolute flex flex-col gap-2.5 ${className}`} style={{ zoom }}>
      <Shelf title={t('common.navStyles')} active={beat === 1}>
        {styles.map((name, i) => (
          <span
            key={name}
            className={`rounded-full border bg-white max-w-[120px] truncate px-2.5 py-1 text-[11px] font-medium ${MOVE} ${i === Math.min(beat, 1) ? 'border-brand-500 text-brand-700 ring-2 ring-brand-100' : 'border-zinc-200 text-zinc-700'}`}
          >
            {name}
          </span>
        ))}
      </Shelf>
      <Shelf title={t('common.navBrand')} active={beat === 2}>
        {DEMO_KIT.colors.map((color, i) => (
          <span
            key={color}
            className={`size-6 rounded-full ring-offset-2 ${MOVE} ${i === 0 && beat >= 2 ? 'ring-2 ring-brand-500' : 'ring-1 ring-zinc-900/10 ring-offset-0'}`}
            style={{ backgroundColor: color }}
          />
        ))}
        <span className="ms-1.5 rounded-full border border-zinc-200 bg-white px-2.5 py-0.5 text-xs text-zinc-800" style={{ fontFamily: DEMO_KIT.font }}>
          {DEMO_KIT.font}
        </span>
      </Shelf>
      <Shelf title={t('common.navUploads')} active={beat === 3}>
        {posts.slice(0, 6).map((p, i) => (
          <span key={p.id} className={`flex size-8 items-end overflow-hidden rounded-lg ${arrive(beat >= 3)}`} style={stagger(i)}>
            <PickerCover post={p} className="w-full" />
          </span>
        ))}
      </Shelf>
    </div>
  )
}

/** The slide as the look scene steps through it, and which of the three it is on. */
export function useLook(carousel: ShowcaseCarousel, beat: number) {
  const slides = useMemo(() => lookSlides(lookSlideOf(carousel.doc.slides)), [carousel])
  return { slides, look: Math.min(beat, slides.length - 1) }
}

/** One slide, restyled as a Carousel Style and then a Brand kit color are picked, and Uploads filling up. */
function Look({ posts, carousel }: StoryData) {
  const beat = useBeat(LOOK_MS)
  const { slides, look } = useLook(carousel, beat)
  return (
    <>
      {slides.map((slide, i) => (
        <div key={i} className={`absolute inset-x-0 top-1 flex justify-center ${MOVE} ${i === look ? '' : 'opacity-0'}`}>
          <StorySlide slide={slide} aspect={carousel.doc.aspect} width={190} />
        </div>
      ))}
      <Shelves beat={beat} posts={posts} carousel={carousel} className="inset-x-4 top-[262px]" />
    </>
  )
}

export const CALENDAR_MS = [700, 800, 1100, 900, 800, 700]

/** The calendar scene's week, and what its beats say: when the post is scheduled for, and whether it has been sent. */
export function useWeek({ posts, carousel }: StoryData, beat: number) {
  const { locale } = useI18n()
  const { doc, video } = carousel
  const week = useMemo(
    () => demoWeek({ title: carousel.title, handle: video.handle, slides: doc.slides.length }, posts.filter((p) => p.id !== carousel.postId)),
    [carousel, doc, video, posts],
  )
  const sent = beat >= 5
  // The week's posts have no stored media: a posted video shows its showcase cover, and the carousel its first slide.
  const thumb = useMemo<DrawThumb>(
    () => (post, className) =>
      post.cover.kind === 'video' && post.cover.mediaId ? (
        <img src={coverSrc(post.cover.mediaId)} alt="" className={`flex-none object-cover ${className}`} />
      ) : (
        <span className={`block flex-none overflow-hidden ${className}`}>
          <DemoSlide doc={doc} index={0} className="" />
        </span>
      ),
    [doc],
  )
  return {
    week,
    thumb,
    sent,
    days: Array.from({ length: 7 }, (_, i) => addDays(dayOf(week.start), i)),
    when: new Intl.DateTimeFormat(locale, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(week.scheduled.createdAt),
    // The scheduled day is the calendar's "today", so the week opens on it.
    today: dayOf(week.scheduled.createdAt),
    byDays: byDay(sent ? [...week.posted, week.scheduled] : week.posted),
  }
}

/** The New post composer, 312px wide, and the cursor that works it: accounts, caption, Schedule, send. `className` places it. */
export function Composer({ beat, posts, carousel, className, zoom }: StoryData & { beat: number; className: string; zoom?: number }) {
  const { t } = useI18n()
  const { week, when, sent } = useWeek({ posts, carousel }, beat)
  const { doc, video } = carousel
  const scheduling = beat >= 3
  const segment = (on: boolean) => `flex-1 rounded-full py-1.5 text-center ${MOVE} ${on ? 'bg-white text-zinc-900 shadow-sm' : 'text-zinc-600'}`
  return (
    <div className={`absolute w-[312px] ${className}`} style={{ zoom }}>
      <div className={`space-y-2.5 rounded-3xl bg-white p-4 shadow-xl ring-1 ring-zinc-900/10 ${MOVE} ${sent ? 'translate-y-4 scale-95 opacity-0' : ''}`}>
        <p className="text-sm font-semibold">{t('welcome.newPost')}</p>
        <div className="flex items-center gap-3">
          <StorySlide slide={doc.slides[0]} aspect={doc.aspect} width={48} className="flex-none rounded-lg" />
          <div className="min-w-0">
            <p className="truncate text-xs font-medium">{carousel.title}</p>
            <p className="text-[11px] text-zinc-500">{kindText(t, week.scheduled)}</p>
          </div>
        </div>
        <div className="flex gap-1.5">
          {(['instagram', 'tiktok', 'facebook'] as const).map((p, i) => (
            <span
              key={p}
              className={`flex h-8 items-center gap-1.5 rounded-full border pe-2.5 ps-1 text-[11px] font-medium ${MOVE} ${beat >= 1 ? 'border-brand-500 bg-brand-50 text-brand-700' : 'border-zinc-200 text-zinc-600'}`}
              style={stagger(i, 150)}
            >
              <span className="relative size-6">
                <SourceCover posts={posts} carousel={carousel} className="size-6 rounded-full [&_img]:object-top" />
                <PlatformBadge platform={p} />
              </span>
              {PLATFORM_LABEL[p]}
            </span>
          ))}
        </div>
        <p className="h-[52px] rounded-2xl border border-zinc-200 px-3 py-2 text-[11px] leading-snug text-zinc-800">
          <span className="line-clamp-2 motion-safe:transition-[clip-path] motion-safe:duration-1000 motion-safe:ease-linear" style={{ clipPath: beat >= 2 ? 'inset(0)' : 'inset(0 100% 0 0)' }}>
            {video.caption ?? carousel.title}
          </span>
        </p>
        <div className="flex items-center gap-2 text-[11px] font-medium">
          <div className="flex w-[136px] flex-none rounded-full bg-zinc-100 p-0.5">
            <span className={segment(!scheduling)}>{t('welcome.postNow')}</span>
            <span className={segment(scheduling)}>{t('welcome.schedule')}</span>
          </div>
          <span className={`h-8 flex-1 rounded-full border border-zinc-200 text-center leading-8 whitespace-nowrap text-zinc-800 ${arrive(scheduling)}`}>{when}</span>
        </div>
        <div className={`motion-safe:transition-transform ${beat === 4 ? 'scale-95' : ''}`}>
          <Button>{t(scheduling ? 'welcome.schedule' : 'welcome.postNow')}</Button>
        </div>
      </div>
      <Cursor
        {...(beat >= 4 ? { x: 156, y: 288 } : beat === 3 ? { x: 108, y: 232 } : beat === 2 ? { x: 146, y: 178 } : beat === 1 ? { x: 72, y: 122 } : { x: 276, y: 336 })}
        press={beat === 1 || beat === 3 || beat === 4}
        hidden={sent}
      />
    </div>
  )
}

/** The composer scheduling the carousel to three accounts, then the calendar with the post on its day. */
function Calendar(data: StoryData) {
  const beat = useBeat(CALENDAR_MS)
  const { t } = useI18n()
  const { days, byDays, today, when, thumb } = useWeek(data, beat)
  return (
    <>
      <div className="absolute inset-x-4 -top-1 [&_li]:motion-safe:animate-drop-in">
        <PhoneWeek days={days} posts={byDays} today={today} empty={null} onOpen={() => {}} thumb={thumb} />
      </div>
      <div className={`absolute inset-x-0 top-[250px] flex flex-col items-center gap-2 ${arrive(beat >= 6)}`}>
        <GlendyMark size={88} mood="happy" />
        <span className={CHIP}>{t('welcome.scheduledFor', { when })}</span>
      </div>
      <Composer beat={beat} {...data} className="top-[104px] start-6" />
    </>
  )
}

/** The creator's own agent, connected over MCP, doing the job from one message: its chat, and under it the browser where the carousel fills in. */
function Agent({ carousel }: StoryData) {
  const job = useAgentJob(carousel)
  const window = 'absolute inset-x-3 overflow-hidden rounded-2xl shadow-xl ring-1 ring-zinc-900/10'
  return (
    <>
      <AgentSwitcher skin={job.skin} className="inset-x-0 top-0" zoom={0.9} />
      <div className={`${window} top-[36px] h-[266px]`} style={skinVars(job.skin)}>
        <AgentChat job={job} compact />
      </div>
      <div className={`${window} top-[312px] h-[196px]`} style={skinVars(job.skin)}>
        <AgentBrowser job={job} carousel={carousel} compact />
      </div>
    </>
  )
}

export const SETUP_MS = [400, 350, 350, 350, 500]

/** The onboarding steps that come next, and connecting an agent on /mcp after them. */
function Setup() {
  const beat = useBeat(SETUP_MS)
  const { t } = useI18n()
  return (
    <>
      <GlendyMark size={128} mood={beat >= SETUP_MS.length ? 'happy' : 'idle'} className="absolute top-2 start-[116px]" />
      <ol>
        {SETUP_STEPS.map((step, i) => (
          <li key={step} className={`absolute inset-x-9 flex h-14 items-center gap-3 rounded-full border border-zinc-100 bg-white px-3 shadow-soft ${arrive(beat >= i + 1)}`} style={{ top: 196 + i * 74 }}>
            <span className="grid size-8 place-items-center rounded-full bg-brand-50 text-sm font-semibold text-brand-700">{i + 1}</span>
            <span className="text-sm font-medium">{t(step)}</span>
          </li>
        ))}
      </ol>
    </>
  )
}

export const SCENES: Record<WelcomeScreenId, (data: StoryData) => ReactNode> = { promise: TwoPosts, agent: Agent, posts: Posts, carousel: Carousel, scratch: Scratch, look: Look, calendar: Calendar, setup: Setup }
