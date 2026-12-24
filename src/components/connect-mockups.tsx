// Three mockups of onboarding's connect step, each saying why to connect and what it unlocks. Shown only on
// /dev/onboarding-connect, on made-up accounts. The one picked becomes src/routes/onboarding/connect.tsx.
import { useState, type ReactNode } from 'react'
import { PhoneWeek } from '#/components/calendar/views'
import { ConnectCard, FEATURE_COPY, type ConnectReturn, type ConnectionRow } from '#/components/connect-card'
import { GlendyMark } from '#/components/glendy-mark'
import { OnboardingCard } from '#/components/onboarding'
import { Button, CARD, CHECKBOX, buttonClass } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import type { I18n, PlainKey } from '#/i18n/translate'
import { addDays, byDay, dayOf } from '#/lib/calendar'
import type { ConnectFeature } from '#/lib/connect'
import { demoWeek } from '#/lib/welcome-story'
import type { Platform } from '#/server/social/types'

export type ConnectMockupProps = {
  brand: { id: string; name: string }
  /** As getConnectStep returns them. */
  options: { platform: Platform; combos: ConnectFeature[][]; initial: ConnectFeature[] | null }[]
  connections: ConnectionRow[]
  /** Every feature a connected account granted. */
  granted: readonly ConnectFeature[]
  result: ConnectReturn
  onBack: () => void
  onFinish: () => void
}

/** What a connected account unlocks, and the feature each one needs. */
const UNLOCKS = [
  { id: 'posts', needs: 'view', label: 'connectMockups.posts', detail: 'connectMockups.postsDetail', tab: 'common.navPosts', icon: <><rect x="3" y="3" width="7" height="7" rx="2" /><rect x="14" y="3" width="7" height="7" rx="2" /><rect x="3" y="14" width="7" height="7" rx="2" /><rect x="14" y="14" width="7" height="7" rx="2" /></> },
  { id: 'convert', needs: 'view', label: 'connectMockups.convert', detail: 'connectMockups.convertDetail', tab: 'common.navCarousels', icon: <><rect x="7" y="4" width="10" height="16" rx="2" /><path d="M4 7v10M20 7v10" /></> },
  { id: 'publish', needs: 'publish', label: 'connectMockups.publish', detail: 'connectMockups.publishDetail', tab: 'publishing.calendarViewCalendar', icon: <><rect x="3" y="4" width="18" height="17" rx="3" /><path d="M8 2v4M16 2v4M3 10h18" /></> },
  { id: 'replies', needs: 'replies', label: 'connectMockups.replies', detail: 'connectMockups.repliesDetail', tab: 'common.navReplies', icon: <><path d="M21 15a3 3 0 0 1-3 3H8l-5 4V6a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3Z" /><path d="M8 8.5h8M8 12.5h5" /></> },
] as const satisfies readonly { id: string; needs: ConnectFeature; label: PlainKey; detail: PlainKey; tab: PlainKey; icon: ReactNode }[]
type Unlock = (typeof UNLOCKS)[number]
type Option = ConnectMockupProps['options'][number]

const HINT = {
  tiktok: 'connectMockups.hintTiktok',
  instagram: 'connectMockups.hintInstagram',
  facebook: 'connectMockups.hintFacebook',
} as const satisfies Record<Platform, PlainKey>

const offers = (option: Option, feature: ConnectFeature) => option.combos.some((c) => c.includes(feature))
/** The unlocks a platform on offer can give. Auto replies drop out while their flag is off, as in the picker. */
const unlocksOf = (options: Option[]) => UNLOCKS.filter((u) => options.some((o) => offers(o, u.needs)))
const featureList = ({ t, locale }: I18n, features: readonly ConnectFeature[]) => new Intl.ListFormat(locale).format(features.map((f) => t(FEATURE_COPY[f].label)))

function Icon({ className = 'size-5', children }: { className?: string; children: ReactNode }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className={`flex-none fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round] ${className}`}>
      {children}
    </svg>
  )
}

const CHECK = <path d="M20 6 9 17l-5-5" />

function Beta({ unlock }: { unlock: Unlock }) {
  const { t } = useI18n()
  if (unlock.id !== 'replies') return null
  return <span className="rounded-full bg-brand-50 px-2 py-0.5 text-xs font-medium text-brand-700">{t('connectMockups.beta')}</span>
}

/** The step's connect card for one platform, and what to know before connecting there. */
function PlatformCard({ option, initial = option.initial, children, ...props }: ConnectMockupProps & { option: Option; initial?: ConnectFeature[] | null; children?: ReactNode }) {
  const { t } = useI18n()
  const { platform, combos } = option
  return (
    <div className="group">
      <ConnectCard
        platform={platform}
        brandId={props.brand.id}
        returnTo="onboarding"
        connections={props.connections.filter((c) => c.platform === platform)}
        result={props.result}
        combos={combos}
        initial={initial}
      />
      <div className="mt-2 space-y-1 px-4 text-xs text-zinc-600">
        {children}
        {(platform !== 'tiktok' || initial?.includes('publish')) && <p>{t(HINT[platform])}</p>}
      </div>
    </div>
  )
}

function Actions({ connections, onBack, onFinish }: ConnectMockupProps) {
  const { t } = useI18n()
  const connected = connections.length > 0
  return (
    <div className="flex gap-3">
      <Button type="button" variant="secondary" onClick={onBack}>
        {t('common.back')}
      </Button>
      {/* Quieter than today's, so that skipping isn't the loudest button on the step. */}
      <Button type="button" variant={connected ? 'primary' : 'secondary'} onClick={onFinish}>
        {t(connected ? 'common.continue' : 'onboarding.connectSkip')}
      </Button>
    </div>
  )
}

/** 1. A list of what connecting unlocks, ticked off as accounts connect, and the questions people hesitate on. */
export function UnlockList(props: ConnectMockupProps) {
  const { t } = useI18n()
  const { brand, options, granted } = props
  const picker = options.some((o) => o.combos.length > 1)
  const replies = options.some((o) => offers(o, 'replies'))
  const questions = [
    { q: t('connectMockups.mustI'), a: t('connectMockups.mustIAnswer') },
    { q: t('connectMockups.willItPost'), a: `${t('connectMockups.willItPostAnswer')}${replies ? ` ${t('connectMockups.repliesFollowRules')}` : ''}` },
    { q: t('connectMockups.whatAccess'), a: t(picker ? 'connectMockups.whatAccessPicker' : 'connectMockups.whatAccessFixed') },
    { q: t('connectMockups.canIUndo'), a: t('connectMockups.canIUndoAnswer') },
  ]
  return (
    <OnboardingCard step="connect" title={t('onboarding.connectTitle', { brand: brand.name })} subtitle={t('connectMockups.optional')}>
      <div className="space-y-6">
        <section className="rounded-2xl bg-zinc-50 p-4">
          <h2 className="text-sm font-semibold">{t('connectMockups.unlocksTitle')}</h2>
          <ul className="mt-3 space-y-3">
            {unlocksOf(options).map((u) => {
              const on = granted.includes(u.needs)
              return (
                <li key={u.id} className="flex gap-3 text-sm">
                  <span role="img" aria-label={t(on ? 'connectMockups.unlocked' : 'connectMockups.locked')} className={`grid size-9 flex-none place-items-center rounded-full transition-colors ${on ? 'bg-emerald-100 text-emerald-700' : 'bg-white text-brand-600'}`}>
                    <Icon className="size-4.5">{on ? CHECK : u.icon}</Icon>
                  </span>
                  <span>
                    <span className="font-medium">{t(u.label)}</span> <Beta unlock={u} />
                    <span className="block text-zinc-600">{t(u.detail)}</span>
                  </span>
                </li>
              )
            })}
          </ul>
        </section>
        {options.map((option) => (
          <PlatformCard key={option.platform} option={option} {...props} />
        ))}
        <div className="divide-y divide-zinc-200 border-y border-zinc-200">
          {questions.map(({ q, a }) => (
            <details key={q} name="connect-questions" className="group/question text-sm">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-3 py-3 font-medium focus-visible:outline-2 focus-visible:outline-brand-500 [&::-webkit-details-marker]:hidden">
                {q}
                <Icon className="size-4 text-zinc-500 group-open/question:rotate-180 motion-safe:transition-transform">
                  <path d="m6 9 6 6 6-6" />
                </Icon>
              </summary>
              <p className="pb-3 text-zinc-600">{a}</p>
            </details>
          ))}
        </div>
        <Actions {...props} />
      </div>
    </OnboardingCard>
  )
}

const VIDEOS = [
  { title: 'connectMockups.previewVideoOne', views: 48_200, tint: 'from-amber-300 to-orange-500' },
  { title: 'connectMockups.previewVideoTwo', views: 21_900, tint: 'from-emerald-300 to-teal-600' },
  { title: 'connectMockups.previewVideoThree', views: 17_400, tint: 'from-rose-300 to-pink-600' },
  { title: 'connectMockups.previewVideoFour', views: 9_800, tint: 'from-sky-300 to-blue-600' },
  { title: 'connectMockups.previewVideoFive', views: 7_100, tint: 'from-violet-300 to-purple-600' },
  { title: 'connectMockups.previewVideoSix', views: 5_600, tint: 'from-lime-300 to-green-600' },
] as const

/** A made-up post's cover: its title on a color. */
function Tile({ title, tint, className }: { title: PlainKey; tint: string; className: string }) {
  const { t } = useI18n()
  return <span className={`flex items-end rounded-xl bg-gradient-to-br p-2 text-xs leading-tight font-semibold text-zinc-950 ${tint} ${className}`}>{t(title)}</span>
}

const FOLLOWERS = 12_400
const HANDLE = 'juniperkitchen'

/** The app as it looks with an account connected, one sample screen per unlock. */
function Scene({ id }: { id: Unlock['id'] }) {
  const { t, locale } = useI18n()
  const compact = new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 })
  if (id === 'posts') {
    return (
      <>
        <p className="text-sm">
          <bdi className="font-semibold">@{HANDLE}</bdi>
          <span className="text-zinc-500"> · {t('accounts.followers', { count: FOLLOWERS, followers: compact.format(FOLLOWERS) })}</span>
        </p>
        <ul className="mt-3 grid grid-cols-3 gap-2">
          {VIDEOS.map((v) => (
            <li key={v.title}>
              <Tile {...v} className="h-20" />
              <p className="mt-1 text-xs text-zinc-600">
                <span className="font-semibold text-zinc-900">{compact.format(v.views)}</span> {t('publishing.postsViews')}
              </p>
            </li>
          ))}
        </ul>
      </>
    )
  }
  if (id === 'convert') {
    const { title, tint } = VIDEOS[0]
    return (
      <div dir="ltr" className="flex h-full items-center justify-center gap-3">
        <Tile title={title} tint={tint} className="h-44 w-24" />
        <Icon className="size-6 text-brand-600">
          <path d="M5 12h14M13 6l6 6-6 6" />
        </Icon>
        <div className="flex">
          <Tile title={title} tint={tint} className="z-20 h-32 w-24 ring-2 ring-white" />
          <span className={`z-10 -ms-16 h-32 w-24 rounded-xl bg-gradient-to-br ring-2 ring-white ${tint}`} />
          <span className={`-ms-16 h-32 w-24 rounded-xl bg-gradient-to-br ring-2 ring-white ${tint}`} />
        </div>
      </div>
    )
  }
  if (id === 'publish') {
    const week = demoWeek({ title: t(VIDEOS[0].title), handle: HANDLE, slides: 6 }, VIDEOS.slice(1, 3).map((v) => ({ id: v.title, caption: t(v.title) })))
    return (
      <PhoneWeek
        days={Array.from({ length: 7 }, (_, i) => addDays(dayOf(week.start), i))}
        posts={byDay([...week.posted, week.scheduled])}
        today={dayOf(week.scheduled.createdAt)}
        empty={null}
        onOpen={() => {}}
        thumb={(_, className) => <span className={`flex-none bg-gradient-to-br ${VIDEOS[0].tint} ${className}`} />}
      />
    )
  }
  return (
    <div className="flex h-full flex-col justify-center gap-3 text-sm">
      <p className="self-start rounded-2xl bg-zinc-100 px-4 py-2.5">{t('connectMockups.previewComment')}</p>
      <p className="self-end rounded-2xl bg-brand-600 px-4 py-2.5 text-white">{t('connectMockups.previewReply')}</p>
      <div className="self-end rounded-2xl border border-zinc-200 bg-white px-4 py-2.5">
        <p>{t('connectMockups.previewMessage')}</p>
        <p dir="ltr" className="text-brand-700">{'juniperkitchen.example/pasta'}</p>
      </div>
    </div>
  )
}

/** 2. The connect cards beside a preview of the app, a tab per unlock. */
export function AppPreview(props: ConnectMockupProps) {
  const { t } = useI18n()
  const [id, setId] = useState<Unlock['id']>('posts')
  const unlocks = unlocksOf(props.options)
  // The flag's switch on the page can take the open tab away.
  const shown = unlocks.find((u) => u.id === id) ?? unlocks[0]
  const on = props.granted.includes(shown.needs)
  const preview = (
    <section aria-label={t('connectMockups.previewTitle')}>
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold">{t('connectMockups.previewTitle')}</h2>
        <span className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${on ? 'bg-emerald-50 text-emerald-800' : 'bg-zinc-100 text-zinc-700'}`}>
          {on && <GlendyMark size={18} mood="happy" />}
          {t(on ? 'connectMockups.unlocked' : 'connectMockups.previewExample')}
        </span>
      </div>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {unlocks.map((u) => (
          <button key={u.id} type="button" aria-pressed={u === shown} onClick={() => setId(u.id)} className={`${buttonClass(u === shown ? 'primary' : 'secondary', 'sm')} px-3!`}>
            {t(u.tab)}
          </button>
        ))}
      </div>
      <div inert className="mt-4 h-72 overflow-hidden rounded-2xl border border-zinc-200 p-2 sm:p-4">
        <Scene id={shown.id} />
      </div>
      <p className="mt-4 text-sm font-medium">
        {t(shown.label)} <Beta unlock={shown} />
      </p>
      <p className="text-sm text-zinc-600">{t(shown.detail)}</p>
      <p className="mt-1 text-xs text-zinc-500">{t('connectMockups.previewNeeds', { feature: t(FEATURE_COPY[shown.needs].label) })}</p>
    </section>
  )
  return (
    <div className="flex w-full items-start justify-center gap-6">
      <OnboardingCard step="connect" title={t('onboarding.connectTitle', { brand: props.brand.name })} subtitle={t('connectMockups.optional')}>
        <div className="space-y-5">
          <div className="border-b border-zinc-200 pb-6 lg:hidden">{preview}</div>
          {props.options.map((option) => (
            <PlatformCard key={option.platform} option={option} {...props} />
          ))}
          <ul className="space-y-2 text-sm text-zinc-600">
            {([
              'connectMockups.onlyWhenAsked',
              ...(unlocks.some((u) => u.id === 'replies') ? (['connectMockups.repliesFollowRules'] as const) : []),
              'connectMockups.disconnectAnytime',
              'connectMockups.worksWithout',
            ] as const).map((key) => (
              <li key={key} className="flex gap-2">
                <Icon className="mt-0.5 size-4 text-emerald-700">{CHECK}</Icon>
                {t(key)}
              </li>
            ))}
          </ul>
          <Actions {...props} />
        </div>
      </OnboardingCard>
      <div className={`w-full max-w-md p-8 max-lg:hidden ${CARD}`}>{preview}</div>
    </div>
  )
}

/** The least the platform can be asked for that covers what the goals need of it. */
const leastFor = (option: Option, needs: ConnectFeature[]) =>
  option.combos.filter((c) => needs.every((n) => c.includes(n) || !offers(option, n))).sort((a, b) => a.length - b.length)[0]

/** 3. Goals first: pick what glendy should help with, then connect only the platforms and the access that takes. */
export function GoalsFirst(props: ConnectMockupProps) {
  const i18n = useI18n()
  const { t } = i18n
  const { options, connections } = props
  const [goals, setGoals] = useState<readonly Unlock['id'][]>([])
  const needs = UNLOCKS.filter((u) => goals.includes(u.id)).map((u) => u.needs)
  const useful = options.filter((o) => needs.some((n) => offers(o, n)) || connections.some((c) => c.platform === o.platform))
  return (
    <OnboardingCard step="connect" title={t('connectMockups.goalsTitle')} subtitle={t('connectMockups.goalsSubtitle')}>
      <div className="space-y-5">
        <ul className="space-y-2">
          {unlocksOf(options).map((u) => {
            const on = goals.includes(u.id)
            return (
              <li key={u.id}>
                <label className={`flex cursor-pointer items-start gap-3 rounded-2xl border p-4 text-sm transition-colors ${on ? 'border-brand-500 bg-brand-50' : 'border-zinc-200 hover:bg-zinc-50'}`}>
                  <input type="checkbox" className={CHECKBOX} checked={on} onChange={() => setGoals(on ? goals.filter((g) => g !== u.id) : [...goals, u.id])} />
                  <span>
                    <span className="font-medium">{t(u.label)}</span> <Beta unlock={u} />
                    <span className="block text-zinc-600">{t(u.detail)}</span>
                  </span>
                </label>
              </li>
            )
          })}
        </ul>
        {useful.length > 0 && (
          <section className="space-y-4">
            <h2 className="text-sm font-semibold">{t('connectMockups.goalsConnect')}</h2>
            {useful.map((option) => {
              const asked = leastFor(option, needs)
              const off = (Object.keys(FEATURE_COPY) as ConnectFeature[]).filter((f) => offers(option, f) && !asked.includes(f))
              return (
                // The picker reads its first choice once, so new goals start it over.
                <PlatformCard key={`${option.platform} ${asked.join()}`} {...props} option={option} initial={asked}>
                  {/* An open picker says it itself, and may have been changed. */}
                  <div className="group-has-[details[open]]:hidden">
                    <p>{t('connectMockups.asksFor', { features: featureList(i18n, asked) })}</p>
                    {off.length > 0 && <p>{t('connectMockups.leavesOff', { features: featureList(i18n, off) })}</p>}
                  </div>
                </PlatformCard>
              )
            })}
          </section>
        )}
        <p className="text-sm text-zinc-600">
          {goals.length > 0
            ? [t('connectMockups.onlyWhenAsked'), goals.includes('replies') && t('connectMockups.repliesFollowRules'), t('connectMockups.disconnectAnytime')].filter(Boolean).join(' ')
            : t('connectMockups.worksWithout')}
        </p>
        <Actions {...props} />
      </div>
    </OnboardingCard>
  )
}
