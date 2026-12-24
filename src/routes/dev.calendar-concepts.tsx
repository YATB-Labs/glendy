// Mockups for review, dev only: three ways to start a carousel from the content calendar. Throwaway. The calendar grids,
// dialogs, cards, picker and hand-off prompt are the app's own; the data is made up and nothing reaches the server.
import { Link, createFileRoute, notFound } from '@tanstack/react-router'
import { useRef, useState, type CSSProperties, type DragEvent, type ReactNode } from 'react'
import { PromptToPaste } from '#/components/agent-handoff'
import { AccountChips } from '#/components/calendar/filters'
import { MonthGrid, PhoneWeek, type DrawThumb } from '#/components/calendar/views'
import { BLOCK_KEY, dayFormat, duration, kindKey } from '#/components/carousel'
import { GlendyMark } from '#/components/glendy-mark'
import { PhonePreview, PostCard } from '#/components/post-card'
import { Dialog, Sheet, SheetHeader } from '#/components/sheet'
import { Button, CARD, Field, GlendyLogo, Picker, buttonClass } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import { carouselPrompt } from '#/lib/agent-handoff'
import { byDay, dateOf, defaultScheduleAt, visibleDays, type Day } from '#/lib/calendar'
import type { ConvertiblePost } from '#/server/carousel/conversions'
import { ACCOUNTS, BRAND_ID, CONCEPTS, COVERS, POSTS, REVIEW, STYLES, TODAY, VIDEOS, datedPrompt, type ConceptId } from './-calendar-concepts/mock'

type Search = { concept: ConceptId; agent: 'on' | 'off' }

export const Route = createFileRoute('/dev/calendar-concepts')({
  beforeLoad: () => {
    if (!import.meta.env.DEV) throw notFound()
  },
  // The days are the browser's, but the server still runs the 404 above.
  ssr: 'data-only',
  validateSearch: (search: Record<string, unknown>): Search => ({
    // Not read from CONCEPTS: this runs in the app's main bundle, which must not carry the made-up data.
    concept: Number(search.concept) === 2 ? 2 : Number(search.concept) === 3 ? 3 : 1,
    agent: search.agent === 'on' ? 'on' : 'off',
  }),
  component: ConceptsPage,
})

/** A carousel on the calendar before it is a post. Today nothing stores this: `carousel` has no date. */
type Plan = { id: string; day: Day | null; title: string; coverId: string | null; stage: 'draft' | 'preparing' | 'agent' }
type Start = (plan: Omit<Plan, 'id' | 'day'>) => void

const STAGE = { draft: 'carousels.pickStateDraft', preparing: 'publishing.calendarVideoPreparing', agent: 'publishing.calendarWaitingAgent' } as const
const DAYS = visibleDays('month', TODAY)
const POSTS_BY_DAY = byDay(POSTS)
const CHIP = 'rounded-full bg-brand-50 px-3 py-1 text-xs font-medium text-brand-700'

const useShortDay = () => {
  const { locale } = useI18n()
  const format = new Intl.DateTimeFormat(locale, { weekday: 'short', month: 'short', day: 'numeric' })
  return (day: Day) => format.format(dateOf(day))
}

function MockCover({ id, className }: { id: string | null; className: string }) {
  const cover = id ? COVERS[id] : null
  if (!cover) return <span className={`block flex-none border-2 border-dashed border-brand-500/60 bg-white ${className}`} />
  return (
    <span className={`@container flex flex-none items-center justify-center overflow-hidden bg-gradient-to-br ${cover.tone} ${className}`}>
      <span className="px-[8cqw] text-center text-[13cqw] leading-tight font-bold text-white drop-shadow">{cover.hook}</span>
    </span>
  )
}
const thumb: DrawThumb = (post, className) => <MockCover id={post.id} className={className} />
const cardCover = (id: string) => (className: string) => <MockCover id={id} className={`aspect-[9/16] ${className}`} />

function ConceptsPage() {
  const { t } = useI18n()
  const { concept, agent } = Route.useSearch()
  const Concept = { 1: MenuConcept, 2: SheetConcept, 3: DragConcept }[concept]
  const tab = 'rounded-full px-3 py-1.5 text-zinc-300 hover:text-white aria-[current]:bg-white aria-[current]:text-zinc-900'
  return (
    <>
      <div className="space-y-2 bg-zinc-900 px-4 py-2 text-xs text-white">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <nav className="flex flex-wrap">
            {CONCEPTS.map((c) => (
              <Link key={c.id} from={Route.fullPath} search={(s) => ({ ...s, concept: c.id })} aria-current={c.id === concept || undefined} className={tab}>
                {c.name}
              </Link>
            ))}
          </nav>
          <span className="flex items-center gap-1 md:ms-auto">
            {REVIEW.agent}
            {(['off', 'on'] as const).map((value) => (
              <Link key={value} from={Route.fullPath} search={(s) => ({ ...s, agent: value })} aria-current={value === agent || undefined} className={tab}>
                {REVIEW[value]}
              </Link>
            ))}
          </span>
        </div>
        <p className="text-zinc-300">
          {CONCEPTS[concept - 1].note} {REVIEW.bar}
        </p>
      </div>
      <div className="md:flex">
        <aside className="hidden w-60 flex-none border-e border-zinc-200 px-6 py-4 text-sm font-medium text-zinc-600 md:block">
          <GlendyLogo />
          <ul className="mt-6 space-y-5">
            {(['common.navCalendar', 'common.navPosts', 'common.navCarousels', 'common.navStyles', 'common.navUploads', 'common.navBrand', 'common.navMcp'] as const).map((key) => (
              <li key={key} className="first:text-brand-700">
                {t(key)}
              </li>
            ))}
          </ul>
        </aside>
        <Concept key={`${concept}-${agent}`} agentOn={agent === 'on'} />
      </div>
    </>
  )
}

/** /calendar's page around the real grids: `actions` in its header, `extra` on each day, `side` beside the month. */
function Calendar({ actions, extra, side, onNew }: { actions: ReactNode; extra: (day: Day) => ReactNode; side?: ReactNode; onNew: (day: Day) => void }) {
  const { t, locale } = useI18n()
  const grid = { posts: POSTS_BY_DAY, today: TODAY, empty: null, onOpen: () => {}, thumb, extra }
  return (
    <main className="flex min-w-0 flex-1 flex-col px-4 py-6 md:min-h-dvh md:px-10 md:py-8">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="me-2 text-2xl font-semibold tracking-tight">{t('common.navCalendar')}</h1>
        <Still className="flex" words={[t('publishing.calendarViewCalendar'), t('publishing.calendarViewList')]} />
        <div className="flex-1" />
        <Still className="hidden md:flex" words={[t('publishing.calendarMonth'), t('publishing.calendarWeek')]} />
        <span className="hidden min-w-32 text-center text-[15px] font-semibold md:block">{new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }).format(dateOf(TODAY))}</span>
        <span className={`${buttonClass('secondary', 'sm')} max-md:hidden`}>{t('publishing.calendarToday')}</span>
        {actions}
      </div>
      <AccountChips accounts={ACCOUNTS} picked={undefined} onChange={() => {}} onConnect={() => {}} />
      <div className="hidden flex-1 gap-6 md:flex">
        <div className="flex min-w-0 flex-1 flex-col">
          <MonthGrid {...grid} days={DAYS} month={dateOf(TODAY).getMonth()} onNew={onNew} />
        </div>
        {side}
      </div>
      <div className="md:hidden">
        <PhoneWeek {...grid} days={visibleDays('week', TODAY)} />
      </div>
    </main>
  )
}

/** The header's view switches, as a picture: they take their real room but do nothing here. */
const Still = ({ words, className }: { words: string[]; className: string }) => (
  <span className={`${className} gap-1 rounded-full bg-zinc-100 p-1 text-sm font-medium text-zinc-600`}>
    {words.map((word) => (
      <span key={word} className="inline-flex h-9 items-center rounded-full px-3.5 first:bg-white first:text-zinc-900 first:shadow-sm sm:h-8">
        {word}
      </span>
    ))}
  </span>
)

/** A planned carousel on its day: dashed, because it isn't a scheduled post yet. */
function PlanCard({ plan, onOpen, onDragStart }: { plan: Plan; onOpen: () => void; onDragStart?: () => void }) {
  const { t } = useI18n()
  return (
    <button
      type="button"
      draggable={!!onDragStart}
      onDragStart={onDragStart}
      onClick={onOpen}
      className="flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-xl border border-dashed border-brand-500 bg-brand-50/60 p-1 text-start text-xs hover:bg-brand-50 focus-visible:outline-2 focus-visible:outline-brand-500 max-md:mt-2 max-md:p-3"
    >
      <MockCover id={plan.coverId} className="h-6.5 w-5.5 rounded-md" />
      <span className="flex min-w-0 flex-col">
        <span className="truncate font-medium text-zinc-900">{plan.title}</span>
        <span className="truncate text-brand-700">{t(STAGE[plan.stage])}</span>
      </span>
    </button>
  )
}

function ComposerNote({ onClose }: { onClose: () => void }) {
  return (
    <Dialog labelledBy="composer-note" onClose={onClose}>
      <p id="composer-note" className="pe-8 text-sm">
        {REVIEW.composer}
      </p>
    </Dialog>
  )
}

/** StylePicker's own picker, over made-up styles. */
function Styles({ value, onChange, none }: { value: string; onChange: (value: string) => void; none: { label: string; detail: string } }) {
  const { t } = useI18n()
  const options = [{ value: 'none', ...none }, ...STYLES.map((s) => ({ value: s.id, label: s.title, detail: s.detail }))]
  return <Picker label={t('styles.pickerLabel')} value={value} onChange={onChange} options={options} />
}

/** Convert's last step: ConvertWithStyle with the agent on, HandoffSheet's style and prompt with it off. */
function StartVideo({ video, day, agentOn, onStart }: { video: ConvertiblePost; day: Day | null; agentOn: boolean; onStart: Start }) {
  const { t } = useI18n()
  const [style, setStyle] = useState<string>(STYLES[0].id)
  const [requestId] = useState(() => crypto.randomUUID())
  const start = (stage: Plan['stage']) => onStart({ title: video.caption!, coverId: video.id, stage })
  const none = agentOn ? { label: t('styles.pickerNone'), detail: t('styles.pickerNoneDetail') } : { label: t('mcp.handoffStyleNone'), detail: t('mcp.handoffStyleNoneDetail') }
  return (
    <div className="space-y-4">
      <Styles value={style} onChange={setStyle} none={none} />
      {agentOn ? (
        <Button type="button" onClick={() => start('preparing')}>
          {t('styles.pickerConvert')}
        </Button>
      ) : (
        // The prompt box has no callback, so a copy is read from the click on its button.
        <div onClick={(e) => (e.target as HTMLElement).textContent === t('mcp.handoffCopyPrompt') && start('agent')}>
          <PromptToPaste prompt={datedPrompt(carouselPrompt({ brandId: BRAND_ID, post: video, requestId, style: STYLES.find((s) => s.id === style) ?? null }), day)} />
        </div>
      )}
    </div>
  )
}

/** StartScratchDialog's form. With the agent off, the app opens a blank board and asks nothing. */
function StartScratch({ agentOn, onStart }: { agentOn: boolean; onStart: Start }) {
  const { t } = useI18n()
  const [style, setStyle] = useState('none')
  const [topic, setTopic] = useState('')
  const styled = style !== 'none'
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault()
        onStart({ title: topic || t('carousels.untitledCarousel'), coverId: null, stage: 'draft' })
      }}
    >
      {agentOn && <Styles value={style} onChange={setStyle} none={{ label: t('carousels.scratchBlank'), detail: t('carousels.scratchBlankDetail') }} />}
      {styled && <Field label={t('carousels.scratchTopic')} value={topic} onChange={(e) => setTopic(e.target.value)} placeholder={t('carousels.scratchTopicPlaceholder')} />}
      <Button type="submit">{t(styled ? 'carousels.scratchDraft' : 'carousels.scratchStartBlank')}</Button>
    </form>
  )
}

function VideoLine({ video }: { video: ConvertiblePost }) {
  const { t } = useI18n()
  return (
    <div className="flex items-center gap-3 pe-10">
      <MockCover id={video.id} className="h-16 w-9 rounded-lg" />
      <div className="min-w-0">
        <p className="text-xs text-zinc-500">{t('mcp.handoffEyebrow')}</p>
        <h2 id="start-title" className="truncate font-semibold">
          {video.caption}
        </h2>
      </div>
    </div>
  )
}

/** The board, reduced to where the day shows up: a chip in its bar and the Share sheet's schedule. */
function Board({ plan, onBack }: { plan: Plan; onBack: () => void }) {
  const { t } = useI18n()
  const shortDay = useShortDay()
  const [share, setShare] = useState(false)
  return (
    <main className="flex min-h-dvh flex-1 flex-col bg-zinc-50">
      <div className="flex flex-wrap items-center gap-3 border-b border-zinc-200 bg-white px-4 py-3">
        <button type="button" onClick={onBack} className="cursor-pointer text-sm font-medium text-brand-700 hover:underline">
          <span aria-hidden className="inline-block rtl:-scale-x-100">←</span> {t('common.navCalendar')}
        </button>
        <h1 className="truncate text-sm font-semibold">{plan.title}</h1>
        {plan.day && <span className={CHIP}>{t('publishing.calendarPlannedFor', { date: shortDay(plan.day) })}</span>}
        <button type="button" onClick={() => setShare(true)} className={`ms-auto ${buttonClass('primary', 'sm')}`}>
          {t('editorPanels.shareTitle')}
        </button>
      </div>
      <div className="m-auto flex aspect-[4/5] w-72 flex-col items-center justify-center gap-3 rounded-3xl border-2 border-dashed border-zinc-300 bg-white p-6 text-center text-sm text-zinc-500">
        <GlendyMark size={56} mood={plan.stage === 'draft' ? 'idle' : 'thinking'} />
        {plan.stage !== 'draft' && <p className="font-medium text-zinc-900">{t(STAGE[plan.stage])}</p>}
        <p>{REVIEW.board}</p>
      </div>
      {share && (
        <Dialog labelledBy="share-title" onClose={() => setShare(false)}>
          <h2 id="share-title" className="mb-5 text-lg font-semibold">
            {t('editorPanels.shareTitle')}
          </h2>
          <div className="space-y-5">
            <Field label={`${t('publishing.formWhen')} · ${t('publishing.formSchedule')}`} type="datetime-local" defaultValue={defaultScheduleAt(plan.day ?? undefined)} />
            <Button type="button" onClick={() => setShare(false)}>
              {t('publishing.formSchedule')}
            </Button>
          </div>
        </Dialog>
      )}
    </main>
  )
}

const newPlan = (day: Day | null, plan: Omit<Plan, 'id' | 'day'>): Plan => ({ id: crypto.randomUUID(), day, ...plan })

// Concept 1: + on a day (and + New in the header) opens a menu. Both carousel paths then use the pages they have today,
// with the day in the URL.

function MenuConcept({ agentOn }: { agentOn: boolean }) {
  const { t } = useI18n()
  const shortDay = useShortDay()
  const [menu, setMenu] = useState<{ day: Day | null; at: DOMRect } | null>(null)
  const [step, setStep] = useState<{ at: 'composer' } | { at: 'scratch' | 'videos'; day: Day | null } | { at: 'board'; plan: Plan } | null>(null)
  // The grid's + says only its day, so the click tells where the menu goes.
  const pressed = useRef<DOMRect>(null)
  const open = (day: Day | null) => setMenu({ day, at: pressed.current! })
  const startOn = (day: Day | null): Start => (plan) => setStep({ at: 'board', plan: newPlan(day, plan) })

  if (step?.at === 'board') return <Board plan={step.plan} onBack={() => setStep(null)} />
  if (step?.at === 'videos') return <VideoPage day={step.day} agentOn={agentOn} onStart={startOn(step.day)} onBack={() => setStep(null)} />
  return (
    <div
      className="flex min-w-0 flex-1"
      onClickCapture={(e) => {
        pressed.current = (e.target as HTMLElement).closest('button')?.getBoundingClientRect() ?? null
      }}
    >
      <Calendar
        actions={
          <button type="button" onClick={() => open(null)} className={buttonClass('primary', 'sm')}>
            {t('publishing.calendarNew')}
          </button>
        }
        onNew={open}
        extra={(day) =>
          day >= TODAY && (
            <button type="button" onClick={() => open(day)} className={`mt-3 w-full md:hidden ${buttonClass('secondary', 'sm')}`}>
              {t('publishing.calendarNewOn', { date: shortDay(day) })}
            </button>
          )
        }
      />
      {menu && (
        <DayMenu
          at={menu.at}
          title={menu.day && shortDay(menu.day)}
          onClose={() => setMenu(null)}
          onPost={() => setStep({ at: 'composer' })}
          onScratch={() => (agentOn ? setStep({ at: 'scratch', day: menu.day }) : startOn(menu.day)({ title: t('carousels.untitledCarousel'), coverId: null, stage: 'draft' }))}
          onVideo={() => setStep({ at: 'videos', day: menu.day })}
        />
      )}
      {step?.at === 'composer' && <ComposerNote onClose={() => setStep(null)} />}
      {step?.at === 'scratch' && (
        <Dialog labelledBy="scratch-title" onClose={() => setStep(null)}>
          <h2 id="scratch-title" className="mb-5 pe-8 text-lg font-semibold tracking-tight">
            {t('carousels.scratchButton')}
          </h2>
          <StartScratch agentOn onStart={startOn(step.day)} />
        </Dialog>
      )}
    </div>
  )
}

const MENU_WIDTH = 240
function DayMenu({ at, title, onClose, onPost, onScratch, onVideo }: { at: DOMRect; title: string | null; onClose: () => void; onPost: () => void; onScratch: () => void; onVideo: () => void }) {
  const { t } = useI18n()
  const row = (icon: ReactNode, label: string, onPick: () => void) => (
    <button
      type="button"
      onClick={() => {
        onClose()
        onPick()
      }}
      className="flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-2xl px-3 text-start text-sm font-medium text-zinc-900 hover:bg-zinc-100 focus-visible:outline-2 focus-visible:outline-brand-500"
    >
      <svg aria-hidden viewBox="0 0 24 24" className="size-5 flex-none fill-none stroke-brand-600 stroke-2 [stroke-linecap:round] [stroke-linejoin:round]">
        {icon}
      </svg>
      {label}
    </button>
  )
  const x = Math.max(8, Math.min(at.left, window.innerWidth - MENU_WIDTH - 16))
  const y = Math.min(at.bottom + 6, window.innerHeight - 240)
  return (
    <div
      ref={(el) => {
        if (el && !el.matches(':popover-open')) el.showPopover()
      }}
      popover="auto"
      onToggle={(e) => e.newState === 'closed' && onClose()}
      style={{ '--x': `${x}px`, '--y': `${y}px`, '--w': `${MENU_WIDTH}px` } as CSSProperties}
      className={`inset-auto m-0 p-2 max-md:inset-x-2 max-md:bottom-2 max-md:w-auto max-md:backdrop:bg-zinc-900/35 md:[left:var(--x)] md:[top:var(--y)] md:w-(--w) ${CARD}`}
    >
      {title && <p className="px-3 pt-1 pb-1.5 text-xs font-medium text-zinc-500">{title}</p>}
      {row(<><rect x="3" y="4" width="18" height="17" rx="3" /><path d="M12 9v7M8.5 12.5h7" /></>, t('publishing.calendarNewPost').replace('+ ', ''), onPost)}
      <p className="mt-1.5 border-t border-zinc-100 px-3 pt-2.5 pb-1 text-xs font-medium text-zinc-500">{t('publishing.calendarMenuCarousel')}</p>
      {row(<><rect x="7" y="4" width="10" height="16" rx="2" /><path d="M4 7v10M20 7v10" /></>, t('carousels.scratchButton'), onScratch)}
      {row(<><rect x="3" y="5" width="18" height="14" rx="3" /><path d="m10 9 5 3-5 3z" /></>, t('carousels.listConvertVideo'), onVideo)}
    </div>
  )
}

/** /carousels/new as it is today, plus the day. */
function VideoPage({ day, agentOn, onStart, onBack }: { day: Day | null; agentOn: boolean; onStart: Start; onBack: () => void }) {
  const { t, locale } = useI18n()
  const shortDay = useShortDay()
  const [video, setVideo] = useState<ConvertiblePost | null>(null)
  const [handoff, setHandoff] = useState(false)
  const meta = video && [t(kindKey(video)), dayFormat(locale).format(new Date(video.postedAt!)), duration(video.durationMs)].join(' · ')
  return (
    <main className="mx-auto max-w-5xl flex-1 px-4 pt-8 pb-56 lg:pb-20">
      <button type="button" onClick={onBack} className="cursor-pointer text-sm font-medium text-brand-700 hover:underline">
        <span aria-hidden className="inline-block rtl:-scale-x-100">←</span> {t('common.navCalendar')}
      </button>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">{t('carousels.pickTitle')}</h1>
        {day && <span className={CHIP}>{t('publishing.calendarPlannedFor', { date: shortDay(day) })}</span>}
      </div>
      <div className="mt-6 lg:grid lg:grid-cols-[minmax(0,1fr)_18rem] lg:gap-10">
        <VideoGrid picked={video} onPick={setVideo} className="grid-cols-3 sm:gap-x-4" />
        <aside className={`space-y-3 max-lg:fixed max-lg:inset-x-0 max-lg:bottom-0 max-lg:z-20 max-lg:border-t max-lg:border-zinc-200 max-lg:bg-white max-lg:p-4 ${video ? '' : 'max-lg:hidden'}`}>
          <PhonePreview post={video} meta={meta} cover={video ? cardCover(video.id) : undefined} className="hidden max-w-[14rem] lg:block" />
          {video?.blocked && <p className="text-sm text-zinc-600">{t(BLOCK_KEY[video.blocked])}</p>}
          {video && !video.blocked && agentOn ? (
            <StartVideo video={video} day={day} agentOn onStart={onStart} />
          ) : (
            <Button type="button" disabled={!video || !!video.blocked} onClick={() => setHandoff(true)}>
              {t('carousels.pickConvert')}
            </Button>
          )}
        </aside>
      </div>
      {handoff && video && (
        <Dialog labelledBy="start-title" onClose={() => setHandoff(false)}>
          <VideoLine video={video} />
          <div className="mt-5">
            {/* As today, copying starts nothing here: the agent opens the board. */}
            <StartVideo video={video} day={day} agentOn={false} onStart={() => {}} />
          </div>
        </Dialog>
      )}
    </main>
  )
}

function VideoGrid({ picked, onPick, className }: { picked: ConvertiblePost | null; onPick: (video: ConvertiblePost) => void; className: string }) {
  return (
    <ul className={`grid gap-x-2 gap-y-4 ${className}`}>
      {VIDEOS.map((v) => (
        <li key={v.id}>
          <PostCard post={v} selected={v === picked} onSelect={() => onPick(v)} cover={cardCover(v.id)} />
        </li>
      ))}
    </ul>
  )
}

// Concept 2: New carousel in the header opens a side sheet with the day, the source and the style. The calendar stays.

function SheetConcept({ agentOn }: { agentOn: boolean }) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const [composer, setComposer] = useState(false)
  const [plans, setPlans] = useState<Plan[]>([])
  const [board, setBoard] = useState<Plan | null>(null)

  function start(plan: Plan) {
    setPlans((p) => [...p, plan])
    // A conversion takes a minute and an agent's prompt stays on screen; a board from scratch is ready now.
    if (plan.stage === 'draft') setBoard(plan)
    if (plan.stage !== 'agent') setOpen(false)
  }

  if (board) return <Board plan={board} onBack={() => setBoard(null)} />
  return (
    <>
      <Calendar
        actions={
          <>
            <button type="button" onClick={() => setOpen(true)} className={buttonClass('secondary', 'sm')}>
              {t('publishing.calendarNewCarousel')}
            </button>
            <button type="button" onClick={() => setComposer(true)} className={buttonClass('primary', 'sm')}>
              {t('publishing.calendarNewPost')}
            </button>
          </>
        }
        onNew={() => setComposer(true)}
        extra={(day) => plans.filter((p) => p.day === day).map((p) => <PlanCard key={p.id} plan={p} onOpen={() => setBoard(p)} />)}
      />
      <Sheet open={open} onClose={() => setOpen(false)} labelledBy="new-carousel">
        <SheetHeader id="new-carousel" title={t('publishing.calendarNewCarousel')} onClose={() => setOpen(false)} />
        <NewCarousel agentOn={agentOn} onStart={start} />
      </Sheet>
      {composer && <ComposerNote onClose={() => setComposer(false)} />}
    </>
  )
}

function NewCarousel({ agentOn, onStart }: { agentOn: boolean; onStart: (plan: Plan) => void }) {
  const { t } = useI18n()
  const [day, setDay] = useState<Day | null>(null)
  const [from, setFrom] = useState<'video' | 'scratch'>('video')
  const [video, setVideo] = useState<ConvertiblePost | null>(null)
  const start: Start = (plan) => onStart(newPlan(day, plan))
  return (
    <div className="space-y-5 px-6 pt-5 pb-8">
      <Field label={t('publishing.calendarCarouselDay')} type="date" min={TODAY} value={day ?? ''} onChange={(e) => setDay(e.target.value || null)} />
      <div role="tablist" className="grid grid-cols-2 gap-1 rounded-full bg-zinc-100 p-1">
        {(['video', 'scratch'] as const).map((value) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={from === value}
            onClick={() => setFrom(value)}
            className="h-9 cursor-pointer rounded-full text-sm font-medium text-zinc-600 aria-selected:bg-white aria-selected:text-zinc-900 aria-selected:shadow-sm"
          >
            {t(value === 'video' ? 'publishing.calendarFromVideo' : 'carousels.fromScratch')}
          </button>
        ))}
      </div>
      {from === 'scratch' ? (
        <StartScratch agentOn={agentOn} onStart={start} />
      ) : video ? (
        <>
          <button type="button" onClick={() => setVideo(null)} className="cursor-pointer text-sm font-medium text-brand-700 hover:underline">
            <span aria-hidden className="inline-block rtl:-scale-x-100">←</span> {t('carousels.pickTitle')}
          </button>
          <VideoLine video={video} />
          <StartVideo video={video} day={day} agentOn={agentOn} onStart={start} />
        </>
      ) : (
        <VideoGrid picked={null} onPick={(v) => !v.blocked && setVideo(v)} className="grid-cols-3" />
      )}
    </div>
  )
}

// Concept 3: a tray of videos and a blank carousel beside the month. Drop one on a day, or press it and then the day.

type Tile = ConvertiblePost | 'blank'
type Held = { tile: Tile } | { plan: Plan }

function DragConcept({ agentOn }: { agentOn: boolean }) {
  const { t } = useI18n()
  const shortDay = useShortDay()
  const [plans, setPlans] = useState<Plan[]>([])
  const [held, setHeld] = useState<Held | null>(null)
  const [over, setOver] = useState<Day | null>(null)
  const [placing, setPlacing] = useState<{ tile: Tile; day: Day } | null>(null)
  const [composer, setComposer] = useState(false)
  const [board, setBoard] = useState<Plan | null>(null)

  function place(day: Day, item = held) {
    setHeld(null)
    setOver(null)
    if (!item) return
    if ('plan' in item) return setPlans((all) => all.map((p) => (p === item.plan ? { ...p, day } : p)))
    if (item.tile === 'blank' && !agentOn) return setPlans((all) => [...all, newPlan(day, { title: t('carousels.untitledCarousel'), coverId: null, stage: 'draft' })])
    setPlacing({ tile: item.tile, day })
  }
  function start(plan: Omit<Plan, 'id' | 'day'>) {
    setPlans((all) => [...all, newPlan(placing!.day, plan)])
    if (plan.stage !== 'agent') setPlacing(null)
  }
  const dayUnder = (e: DragEvent) => (e.target as HTMLElement).closest('section')?.querySelector<HTMLElement>('[data-day]')?.dataset.day ?? null

  const tile = (item: Tile, onPress: () => void) => {
    const picked = !!held && 'tile' in held && held.tile === item
    const blocked = item !== 'blank' && !!item.blocked
    return (
      <li key={item === 'blank' ? 'blank' : item.id} draggable={!blocked} onDragStart={() => setHeld({ tile: item })} onDragEnd={() => setHeld(null)} className={`w-24 flex-none md:w-auto ${blocked ? '' : 'md:cursor-grab'}`}>
        {item === 'blank' ? (
          <button type="button" aria-pressed={picked} onClick={onPress} className="w-full cursor-pointer text-start text-xs font-medium text-zinc-800 focus-visible:outline-2 focus-visible:outline-brand-500 sm:text-sm">
            <span className={`mb-2 flex aspect-[9/16] items-center justify-center rounded-2xl border-2 border-dashed text-2xl text-brand-600 ${picked ? 'border-brand-500 bg-brand-50' : 'border-zinc-300 hover:border-brand-500'}`}>+</span>
            {t('publishing.calendarBlankCarousel')}
          </button>
        ) : (
          <PostCard post={item} selected={picked} onSelect={() => !blocked && onPress()} cover={cardCover(item.id)} />
        )}
      </li>
    )
  }

  if (board) return <Board plan={board} onBack={() => setBoard(null)} />
  return (
    <div
      className="flex min-w-0 flex-1"
      onDragOver={(e) => {
        const day = held && dayUnder(e)
        if (day) e.preventDefault()
        setOver(day)
      }}
      onDrop={(e) => {
        const day = dayUnder(e)
        if (day) place(day)
      }}
    >
      <Calendar
        actions={
          <button type="button" onClick={() => setComposer(true)} className={buttonClass('primary', 'sm')}>
            {t('publishing.calendarNewPost')}
          </button>
        }
        onNew={() => setComposer(true)}
        extra={(day) =>
          day >= TODAY && (
            <div data-day={day} className="flex flex-1 flex-col gap-0.5">
              {plans.filter((p) => p.day === day).map((p) => (
                <PlanCard key={p.id} plan={p} onOpen={() => setBoard(p)} onDragStart={() => setHeld({ plan: p })} />
              ))}
              {held && (
                <button
                  type="button"
                  aria-label={`${t('publishing.calendarPlaceHere')}, ${shortDay(day)}`}
                  onClick={() => place(day)}
                  className={`hidden min-h-7 flex-1 cursor-pointer rounded-xl border border-dashed text-xs font-medium md:block ${over === day ? 'border-brand-600 bg-brand-100 text-brand-700' : 'border-brand-500/40 text-transparent hover:border-brand-600 hover:bg-brand-50 hover:text-brand-700 focus-visible:text-brand-700'}`}
                >
                  {t('publishing.calendarPlaceHere')}
                </button>
              )}
              <section className="mt-6 md:hidden">
                <h2 className="mb-2 text-sm font-semibold text-zinc-500">{t('publishing.calendarTrayTitle')}</h2>
                <ul className="-mx-4 flex gap-3 overflow-x-auto px-4 pt-1 pb-3">{(['blank', ...VIDEOS] as Tile[]).map((item) => tile(item, () => place(day, { tile: item })))}</ul>
              </section>
            </div>
          )
        }
        side={
          <aside className="mt-3 w-56 flex-none">
            <h2 className="text-sm font-semibold">{t('publishing.calendarTrayTitle')}</h2>
            <p className="mb-3 text-xs text-zinc-500">{t('publishing.calendarTrayHint')}</p>
            <ul className="grid grid-cols-2 gap-3">
              {(['blank', ...VIDEOS] as Tile[]).map((item) => tile(item, () => setHeld((h) => (h && 'tile' in h && h.tile === item ? null : { tile: item }))))}
            </ul>
          </aside>
        }
      />
      {placing && (
        <Dialog labelledBy="start-title" onClose={() => setPlacing(null)}>
          {placing.tile === 'blank' ? (
            <h2 id="start-title" className="pe-8 text-lg font-semibold tracking-tight">
              {t('publishing.calendarBlankCarousel')}
            </h2>
          ) : (
            <VideoLine video={placing.tile} />
          )}
          <p className={`mt-4 mb-5 inline-block ${CHIP}`}>{t('publishing.calendarPlannedFor', { date: shortDay(placing.day) })}</p>
          {placing.tile === 'blank' ? (
            <StartScratch agentOn onStart={start} />
          ) : (
            <StartVideo video={placing.tile} day={placing.day} agentOn={agentOn} onStart={start} />
          )}
        </Dialog>
      )}
      {composer && <ComposerNote onClose={() => setComposer(false)} />}
    </div>
  )
}
