// The form both the composer and the Share sheet's Post tab post with: a chip per account saying what it gets (or why
// it can't, greyed), then Buffer-style tabs: All holds the shared caption, and each picked account can have its own
// caption and, for TikTok and YouTube, the settings they require. A single video also has a cover (shared on All, or an
// account's own) and, on Instagram, a trial switch. It reads plain media facts, so it doesn't care whether the files are
// uploads or a carousel's slides.
import { useCallback, useEffect, useRef, useState, type Dispatch, type KeyboardEvent, type ReactNode } from 'react'
import { GlendyMark } from '#/components/glendy-mark'
import { BLOCKED, ERROR_MESSAGE, PLATFORM_LABEL, reconnectHref, targetName } from '#/components/publish'
import { useI18n } from '#/i18n/react'
import type { I18n, PlainKey } from '#/i18n/translate'
import { rowStep } from '#/lib/direction'
import { tiktokSettings } from '#/lib/tiktok-publish'
import { NOTICE, PostNotices } from '#/components/publish-notice'
import { LockGlyph, TiktokConsent, TiktokReviewBubble, TiktokSettingsForm } from '#/components/publish-tiktok'
import { YoutubeConsent, YoutubeSettingsForm } from '#/components/publish-youtube'
import { buttonClass, Field, FormError, SWITCH, TEXTAREA } from '#/components/ui'
import { defaultScheduleAt, localTimeZoneShort } from '#/lib/calendar'
import { clock } from '#/lib/format'
import type { Cover } from '#/lib/meta-publish'
import { noticesFor, PLATFORM_RULES, type MediaFacts } from '#/lib/publish-rules'
import { getShareTargets } from '#/server/publish/functions'
import type { PublishTarget } from '#/server/publish/jobs'
import type { Platform } from '#/server/social/types'
import { FORMAT_LABEL, hasSettings, parseSchedule, shownTab, type Choice, type ComposerAction, type ComposerState, type PostBlock } from './composer-state'
import { Avatar, LINK } from './post-progress'

export type Targets = { at: 'loading' } | { at: 'ready'; targets: PublishTarget[] } | { at: 'failed' }

/** The brand's accounts, fetched when the form opens. */
export function useShareTargets(brandId: string) {
  const [targets, setTargets] = useState<Targets>({ at: 'loading' })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let ignore = false
    getShareTargets({ data: { brandId } })
      .then((result) => !ignore && setTargets(result.ok ? { at: 'ready', targets: result.targets } : { at: 'failed' }))
      .catch(() => !ignore && setTargets({ at: 'failed' }))
    return () => {
      ignore = true
    }
  }, [brandId, attempt])
  const reload = () => {
    setTargets({ at: 'loading' })
    setAttempt((n) => n + 1)
  }
  return [targets, reload] as const
}

/** "Post to Instagram", "Post to 3 accounts", or "Schedule for Instagram", "Schedule for 3 accounts". */
export function postLabel(t: I18n['t'], active: Choice[], scheduled: boolean) {
  if (active.length === 0) return t(scheduled ? 'publishing.formSchedule' : 'publishing.formPost')
  if (active.length > 1) return t(scheduled ? 'publishing.formScheduleForMany' : 'publishing.formPostToMany', { count: active.length })
  return t(scheduled ? 'publishing.formScheduleFor' : 'publishing.formPostTo', { platform: PLATFORM_LABEL[active[0].target.platform] })
}

/** A greyed chip's word for why. */
function shortReason(t: I18n['t'], platform: Platform, block: PostBlock) {
  switch (block) {
    case 'unsupported_media':
      return t(platform === 'facebook' ? 'publishing.formPhotosOnly' : 'publishing.formOneVideoOnly')
    case 'too_many_files':
      return t('publishing.formUpTo', { max: PLATFORM_RULES[platform].maxItems })
    case 'needs_reauth':
    case 'missing_scope':
      return t('publishing.formReconnectShort')
    case 'unsupported':
      return t('publishing.formComingSoon')
    case 'pending_review':
      return t('publishing.formInReview')
    default:
      return t('publishing.formCannotPost')
  }
}

/** The line under the chips that says why. */
function reasonText(t: I18n['t'], platform: Platform, block: PostBlock, files: number) {
  switch (block) {
    case 'needs_reauth':
    case 'missing_scope':
    case 'unsupported':
      return t(BLOCKED[block])
    case 'unsupported_media':
      return t(platform === 'facebook' ? 'publishing.formFacebookPhotosOnly' : platform === 'youtube' ? 'publishing.formYoutubeOneVideo' : 'publishing.formTiktokOneVideo')
    case 'too_many_files': {
      const max = PLATFORM_RULES[platform].maxItems
      return t('publishing.formRemoveExtra', { max, extra: files - max })
    }
    default:
      return t(ERROR_MESSAGE[block])
  }
}

/** The words beside an account that isn't ready to post. */
const NEEDS = {
  settings: 'publishing.formNeedsSettings',
  caption_too_long: 'publishing.formNeedsCaption',
  angle_brackets: 'publishing.formNeedsNoBrackets',
} as const satisfies Record<NonNullable<Choice['needs']>, PlainKey>
const needsText = (t: I18n['t'], { needs, target }: Choice) => t(needs === 'settings' && target.platform === 'youtube' ? 'publishing.formNeedsYoutubeSettings' : NEEDS[needs!])

/** A single video's cover choices: the video to show a frame of, and the cover step to open for a tab. */
export type ReelCover = { src: string; poster: string | null; onChoose: (tab: string) => void }

export type CaptionDraftTarget = { tab: 'all' | string; platform?: Platform; maxLength: number }
export type DraftCaptionHandler = (target: CaptionDraftTarget) => Promise<{ ok: true; caption: string } | { ok: false; error: string }>

type CaptionDraftControl = {
  draftingTab: string | null
  disabled: boolean
  error: { tab: string; message: string } | null
  run: (target: CaptionDraftTarget) => void
  markEdited: (tab: string) => void
}

type Props = {
  brandId: string
  /** Set for a single video. */
  reel?: ReelCover
  targets: Targets
  choices: Choice[]
  media: readonly MediaFacts[]
  state: ComposerState
  dispatch: Dispatch<ComposerAction>
  onReload: () => void
  /** Optional caption drafter (used by ShareSheet's Post tab). */
  onDraftCaption?: DraftCaptionHandler
  draftCaptionDisabled?: boolean
  /** Copy in place of a reason's own, where the owner knows better (the Share sheet's shape). */
  reasons?: Partial<Record<PostBlock, string>>
  /** Offered beside a notice, where the files can be downloaded to post by hand. */
  onDownload?: () => void
  children?: ReactNode
}

export function PostForm({ brandId, reel, targets, choices, media, state, dispatch, onReload, onDraftCaption, draftCaptionDisabled = false, reasons = {}, onDownload, children }: Props) {
  const { t } = useI18n()
  const [draftingTab, setDraftingTab] = useState<string | null>(null)
  const [draftError, setDraftError] = useState<{ tab: string; message: string } | null>(null)
  // The locked TikTok chip whose bubble a tap opened: touch has no hover.
  const [peek, setPeek] = useState<string | null>(null)
  const mounted = useRef(true)
  const editVersion = useRef<Record<string, number>>({})
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const captionDraft: CaptionDraftControl | undefined = onDraftCaption
    ? {
        draftingTab,
        disabled: draftCaptionDisabled || draftingTab !== null,
        error: draftError,
        markEdited: (forTab) => {
          editVersion.current[forTab] = (editVersion.current[forTab] ?? 0) + 1
          setDraftError((prev) => (prev?.tab === forTab ? null : prev))
        },
        run: (target) => {
          if (draftCaptionDisabled || draftingTab !== null) return
          const version = editVersion.current[target.tab] ?? 0
          setDraftingTab(target.tab)
          setDraftError(null)
          onDraftCaption(target)
            .then((result) => {
              if (!mounted.current) return
              if (!result.ok) {
                setDraftError({ tab: target.tab, message: t('publishing.formDraftFailed') })
                return
              }
              if ((editVersion.current[target.tab] ?? 0) !== version) return
              if (target.tab === 'all') dispatch({ type: 'caption', caption: result.caption })
              else dispatch({ type: 'accountCaption', accountId: target.tab, caption: result.caption })
            })
            .catch(() => {
              if (!mounted.current) return
              setDraftError({ tab: target.tab, message: t('publishing.formDraftFailed') })
            })
            .finally(() => {
              if (mounted.current) setDraftingTab(null)
            })
        },
      }
    : undefined

  if (targets.at === 'loading') {
    return (
      <p role="status" className="text-sm text-zinc-600">
        {t('publishing.formLoadingAccounts')}
      </p>
    )
  }
  if (targets.at === 'failed') {
    return (
      <div role="alert" className="flex items-center justify-between gap-3 rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-800">
        {t('publishing.formAccountsFailed')}
        <button type="button" onClick={onReload} className={buttonClass('secondary', 'sm')}>
          {t('common.retry')}
        </button>
      </div>
    )
  }
  if (choices.length === 0) {
    return (
      <div className="flex flex-col items-center rounded-3xl border-2 border-dashed border-zinc-200 px-6 py-8 text-center">
        <GlendyMark size={48} />
        <p className="mt-3 text-sm font-medium text-zinc-900">{t('publishing.formNoAccounts')}</p>
        <a href="/posts" className={`mt-4 ${buttonClass('secondary', 'sm')}`}>
          {t('publishing.formConnect')}
        </a>
      </div>
    )
  }
  // An account blocked for good (reconnect) says why even when it isn't picked, as on a Post again.
  const stopped = choices.filter((c) => c.block && c.block !== 'pending_review' && (c.target.blocked || !state.off.includes(c.target.accountId)))
  const active = choices.filter((c) => c.active)
  const notices = [...new Set(active.flatMap((c) => noticesFor(c.target.platform, c.format)))]
  const tab = shownTab(state, choices)
  // The settings forms stay mounted while their accounts are picked, so a tab switch or a greyed spell keeps their choices.
  const withSettings = choices.filter((c) => hasSettings(c.target.platform) && !c.target.blocked && !state.off.includes(c.target.accountId))
  return (
    <div>
      <div role="group" aria-label={t('publishing.formAccounts')} className="flex flex-wrap gap-2">
        {choices.map(({ target, block, active: on, format, trial }) => {
          // A chip TikTok's review locks stays focusable and tappable, so glendy's bubble can say why.
          const locked = block === 'pending_review'
          const short = noticesFor(target.platform, format).map((n) => ` · ${t(NOTICE[n].short)}`)
          return (
            <span key={target.accountId} className="group relative flex max-w-full">
              <button
                type="button"
                aria-pressed={on}
                aria-describedby={locked ? `review-${target.accountId}` : stopped.some((c) => c.target === target) ? `reason-${target.accountId}` : undefined}
                aria-disabled={locked || undefined}
                disabled={block !== null && !locked}
                onClick={() => (locked ? setPeek(peek === target.accountId ? null : target.accountId) : dispatch({ type: 'toggle', accountId: target.accountId }))}
                onBlur={locked ? () => setPeek(null) : undefined}
                className="inline-flex h-12 max-w-full items-center gap-2.5 rounded-full border border-zinc-200 pe-4 ps-1.5 text-start text-sm text-zinc-900 transition-colors not-disabled:not-aria-disabled:hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 disabled:cursor-not-allowed disabled:text-zinc-400 aria-disabled:cursor-help aria-disabled:text-zinc-400 aria-pressed:border-brand-500 aria-pressed:bg-brand-50"
              >
                <Avatar target={target} dim={block !== null} />
                <span className="min-w-0 leading-tight">
                  <span className="block truncate">
                    <span className="sr-only">{PLATFORM_LABEL[target.platform]} </span>
                    <bdi>{targetName(target, t('publishing.account'))}</bdi>
                  </span>
                  {(format || block) && (
                    <span className={`block text-xs ${block ? 'text-zinc-400' : on ? `font-semibold ${short.length ? 'text-amber-800' : 'text-brand-700'}` : 'text-zinc-500'}`}>
                      {locked && <LockGlyph />}
                      {block ? shortReason(t, target.platform, block) : t(trial ? 'publishing.formTrialChip' : FORMAT_LABEL[format!])}
                      {!block && short}
                    </span>
                  )}
                </span>
              </button>
              {locked && <TiktokReviewBubble id={`review-${target.accountId}`} open={peek === target.accountId} />}
            </span>
          )
        })}
        <a
          href="/posts"
          className="inline-flex h-12 items-center rounded-full border border-dashed border-zinc-300 px-4 text-sm text-zinc-600 transition-colors hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
        >
          {t('publishing.connectMore')}
        </a>
      </div>
      {stopped.length > 0 && (
        <ul className="mt-3 space-y-1 text-xs text-zinc-600">
          {stopped.map(({ target, block }) => (
            <li key={target.accountId} id={`reason-${target.accountId}`}>
              <span className="font-medium text-zinc-700"><bdi>{targetName(target, t('publishing.account'))}</bdi></span> · {reasons[block!] ?? reasonText(t, target.platform, block!, media.length)}{' '}
              {(block === 'needs_reauth' || block === 'missing_scope') && (
                <a href={reconnectHref(target, brandId)} className={LINK}>
                  {t('publishing.reconnect')}
                </a>
              )}
            </li>
          ))}
        </ul>
      )}
      <PostNotices notices={notices}>
        {onDownload && (
          <button type="button" onClick={onDownload} className={buttonClass('secondary', 'sm')}>
            {t('editorPanels.shareDownloadInstead')}
          </button>
        )}
      </PostNotices>

      {active.length > 0 && <Tabs active={active} tab={tab} onTab={(t) => dispatch({ type: 'tab', tab: t })} />}
      <div role="tabpanel" id="post-panel" aria-labelledby={`post-tab-${tab}`} className="mt-4">
        {tab === 'all' ? (
          <AllTab active={active} state={state} dispatch={dispatch} reel={reel} captionDraft={captionDraft} />
        ) : (
          <AccountTab choice={active.find((c) => c.target.accountId === tab)!} dispatch={dispatch} reel={reel} captionDraft={captionDraft} />
        )}
        {withSettings.map((c) => (
          <div key={c.target.accountId} hidden={tab !== c.target.accountId} className="mt-5 border-t border-zinc-100 pt-5">
            <SettingsSlot brandId={brandId} target={c.target} media={media} dispatch={dispatch} />
          </div>
        ))}
      </div>
      {active.length > 0 && <ScheduleRow scheduledAt={state.scheduledAt} dispatch={dispatch} />}
      {children}
      {active.some((c) => c.target.platform === 'tiktok') && (
        <TiktokConsent branded={active.some((c) => tiktokSettings.safeParse(c.settings).data?.brandedContent)} />
      )}
      {active.some((c) => c.target.platform === 'youtube') && <YoutubeConsent />}
    </div>
  )
}

/** Post now | Schedule, plus a local date/time input when scheduling. */
function ScheduleRow({ scheduledAt, dispatch }: { scheduledAt: string | null; dispatch: Dispatch<ComposerAction> }) {
  const { t, locale } = useI18n()
  const scheduling = scheduledAt !== null
  const invalid = scheduling && parseSchedule(scheduledAt) === null
  const tz = scheduling ? localTimeZoneShort(new Date(scheduledAt), locale) : ''
  return (
    <div className="mt-5 border-t border-zinc-100 pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-medium text-zinc-700">{t('publishing.formWhen')}</span>
        <div role="group" aria-label={t('publishing.formWhenToPost')} className="inline-flex gap-1 rounded-full bg-zinc-100 p-1">
          <button
            type="button"
            aria-pressed={!scheduling}
            onClick={() => dispatch({ type: 'schedule', scheduledAt: null })}
            className="h-8 cursor-pointer rounded-full px-3 text-xs font-medium text-zinc-600 transition-colors focus-visible:outline-2 focus-visible:outline-brand-500 aria-pressed:bg-white aria-pressed:text-zinc-900 aria-pressed:shadow-sm"
          >
            {t('publishing.postNow')}
          </button>
          <button
            type="button"
            aria-pressed={scheduling}
            onClick={() => dispatch({ type: 'schedule', scheduledAt: scheduledAt ?? defaultScheduleAt() })}
            className="h-8 cursor-pointer rounded-full px-3 text-xs font-medium text-zinc-600 transition-colors focus-visible:outline-2 focus-visible:outline-brand-500 aria-pressed:bg-white aria-pressed:text-zinc-900 aria-pressed:shadow-sm"
          >
            {t('publishing.formSchedule')}
          </button>
        </div>
      </div>
      {scheduling && (
        <div className="mt-3">
          <Field
            id="post-schedule-at"
            label={tz ? t('publishing.formDateTimeZone', { zone: tz }) : t('publishing.formDateTime')}
            type="datetime-local"
            value={scheduledAt}
            onChange={(e) => dispatch({ type: 'schedule', scheduledAt: e.target.value })}
          />
          {invalid && (
            <p role="alert" className="mt-1.5 text-xs text-red-700">
              {t('publishing.sheetPastTime')}
            </p>
          )}
        </div>
      )}
    </div>
  )
}

/** All, then a tab per account that will post: its avatar, its name while open, and a dot when it's customized (blue)
 *  or needs something (amber). The arrow keys move between them. */
function Tabs({ active, tab, onTab }: { active: Choice[]; tab: string; onTab: (tab: string) => void }) {
  const { t } = useI18n()
  const ids = ['all', ...active.map((c) => c.target.accountId)]
  const move = (from: string, by: number) => {
    const next = ids[(ids.indexOf(from) + by + ids.length) % ids.length]
    onTab(next)
    document.getElementById(`post-tab-${next}`)?.focus()
  }
  const tabProps = (id: string) => ({
    type: 'button' as const,
    role: 'tab',
    id: `post-tab-${id}`,
    'aria-selected': tab === id,
    'aria-controls': 'post-panel',
    tabIndex: tab === id ? 0 : -1,
    onClick: () => onTab(id),
    onKeyDown: (e: KeyboardEvent) => {
      const by = rowStep(e.key, e.currentTarget)
      if (by) move(id, by)
    },
  })
  return (
    <div role="tablist" aria-label={t('publishing.formEditFor')} className="mt-5 flex gap-1 overflow-x-auto rounded-full bg-zinc-100 p-1">
      <button {...tabProps('all')} className="h-9 shrink-0 rounded-full px-3.5 text-sm font-medium text-zinc-600 focus-visible:outline-2 focus-visible:outline-brand-500 aria-selected:bg-white aria-selected:text-zinc-900 aria-selected:shadow-sm">
        {t('common.all')}
      </button>
      {active.map((c) => {
        const id = c.target.accountId
        return (
          <button
            key={id}
            {...tabProps(id)}
            aria-label={targetName(c.target, t('publishing.account'))}
            className="relative inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full pe-1 ps-0.5 text-sm font-medium text-zinc-600 focus-visible:outline-2 focus-visible:outline-brand-500 aria-selected:bg-white aria-selected:pe-3 aria-selected:text-zinc-900 aria-selected:shadow-sm"
          >
            <span className="origin-left scale-[0.89] rtl:origin-right">
              <Avatar target={c.target} />
            </span>
            {tab === id && <span className="-ms-1 truncate"><bdi>{targetName(c.target, t('publishing.account'))}</bdi></span>}
            {(c.needs || c.customized) && <span aria-hidden className={`absolute top-1 end-1 size-2 rounded-full ring-2 ring-zinc-100 ${c.needs ? 'bg-amber-500' : 'bg-brand-600'}`} />}
          </button>
        )
      })}
    </div>
  )
}

const counter = (length: number, max: number) => (
  <p className={`mt-1 text-end text-xs tabular-nums ${length > max ? 'font-medium text-red-700' : 'text-zinc-400'}`}>
    {length} / {max}
  </p>
)

/** A cover's word: the first frame, a moment, or a photo. */
const coverText = (t: I18n['t'], cover: Cover | null) =>
  !cover ? t('publishing.formFirstFrame') : cover.kind === 'frame' ? t('publishing.formFrameAt', { time: clock(cover.ms) }) : t('publishing.formYourPhoto')

const COVER_ACTIONS = {
  change: { text: 'publishing.formChange', label: 'publishing.formChangeCover' },
  choose: { text: 'publishing.formChoose', label: 'publishing.formChooseCover' },
  pickFrame: { text: 'publishing.formPickFrame', label: 'publishing.formPickFrameCover' },
} as const

function CoverThumb({ reel, cover }: { reel: ReelCover; cover: Cover | null }) {
  const size = 'h-12 w-[27px] shrink-0 rounded-lg bg-zinc-700 object-cover'
  if (cover?.kind === 'image') return <img src={`/api/media/${cover.mediaId}/file`} alt="" className={size} />
  // A media fragment shows the frame at that moment.
  if (cover) return <video key={cover.ms} src={`${reel.src}#t=${cover.ms / 1000}`} muted playsInline preload="metadata" aria-hidden className={size} />
  return reel.poster ? <img src={reel.poster} alt="" className={size} /> : <span aria-hidden className={`block ${size}`} />
}

/** The cover row: the cover, what it is, and the button that opens the cover step. */
function CoverRow({ reel, cover, detail, action, onChoose }: { reel: ReelCover; cover: Cover | null; detail?: ReactNode; action: keyof typeof COVER_ACTIONS; onChoose: () => void }) {
  const { t } = useI18n()
  return (
    <div className="flex items-center gap-3">
      <CoverThumb reel={reel} cover={cover} />
      <p className="min-w-0 flex-1 text-sm leading-tight">
        <span className="block font-medium text-zinc-700">{t('publishing.formCover')}</span>
        <span className="text-xs text-zinc-500">
          {coverText(t, cover)}
          {detail}
        </span>
      </p>
      <button type="button" onClick={onChoose} aria-label={t(COVER_ACTIONS[action].label)} className={buttonClass('secondary', 'sm')}>
        {t(COVER_ACTIONS[action].text)}
      </button>
    </div>
  )
}

function DraftCaptionButton({ drafting, disabled, hasText, onClick }: { drafting: boolean; disabled: boolean; hasText: boolean; onClick: () => void }) {
  const { t } = useI18n()
  return (
    <button type="button" disabled={disabled} onClick={onClick} className={`inline-flex items-center gap-1.5 ${buttonClass('secondary', 'sm')}`}>
      <GlendyMark size={16} mood={drafting ? 'thinking' : 'idle'} />
      {t(drafting ? 'publishing.formDrafting' : hasText ? 'publishing.formRedraft' : 'publishing.formDraftWith')}
    </button>
  )
}

function AllTab({ active, state, dispatch, reel, captionDraft }: { active: Choice[]; state: ComposerState; dispatch: Dispatch<ComposerAction>; reel?: ReelCover; captionDraft?: CaptionDraftControl }) {
  const { t } = useI18n()
  const shared = active.filter((c) => !c.ownCaption)
  // The account with the least room left sets the count.
  const [tightest] = [...shared].sort((a, b) => a.captionMax - a.captionLength - (b.captionMax - b.captionLength))
  const max = tightest?.captionMax ?? 2200
  const customized = active.filter((c) => c.customized).length
  const needing = active.filter((c) => c.needs)
  const drafting = captionDraft?.draftingTab === 'all'
  const error = captionDraft?.error?.tab === 'all' ? captionDraft.error.message : null
  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <label htmlFor="post-caption" className="block text-sm font-medium text-zinc-700">
          {t('publishing.caption')}
        </label>
        {captionDraft && (
          <DraftCaptionButton
            drafting={drafting}
            disabled={captionDraft.disabled}
            hasText={state.caption.trim().length > 0}
            onClick={() => captionDraft.run({ tab: 'all', maxLength: max })}
          />
        )}
      </div>
      <textarea
        id="post-caption"
        value={state.caption}
        rows={3}
        placeholder={t('publishing.formCaptionPlaceholder')}
        onChange={(e) => {
          captionDraft?.markEdited('all')
          dispatch({ type: 'caption', caption: e.target.value })
        }}
        className={`mt-1.5 resize-y ${TEXTAREA}`}
      />
      {counter(tightest?.captionLength ?? state.caption.length, max)}
      {error && (
        <div className="mt-2">
          <FormError message={error} />
        </div>
      )}
      {reel && (
        <div className="mt-3 border-t border-zinc-100 pt-4">
          <CoverRow reel={reel} cover={state.cover} action={state.cover ? 'change' : 'choose'} onChoose={() => reel.onChoose('all')} />
        </div>
      )}
      {(customized > 0 || needing.length > 0) && (
        <p className="mt-2 flex flex-wrap gap-1.5">
          {customized > 0 && <span className="inline-flex h-6 items-center rounded-full bg-brand-100 px-2.5 text-xs font-semibold text-brand-700">{t('publishing.formCustomized', { count: customized })}</span>}
          {needing.map((c) => (
            <button
              key={c.target.accountId}
              type="button"
              onClick={() => dispatch({ type: 'tab', tab: c.target.accountId })}
              className="inline-flex h-6 cursor-pointer items-center rounded-full bg-amber-100 px-2.5 text-xs font-semibold text-amber-800 hover:bg-amber-200 focus-visible:outline-2 focus-visible:outline-brand-500"
            >
              <span>
                <bdi>{targetName(c.target, t('publishing.account'))}</bdi> · {needsText(t, c)}
              </span>
            </button>
          ))}
        </p>
      )}
    </>
  )
}

/** An account's own caption and cover: the shared ones until changed here; Use shared drops them. Instagram's trial reel. */
function AccountTab({ choice, dispatch, reel, captionDraft }: { choice: Choice; dispatch: Dispatch<ComposerAction>; reel?: ReelCover; captionDraft?: CaptionDraftControl }) {
  const { t } = useI18n()
  const id = choice.target.accountId
  const name = targetName(choice.target, t('publishing.account'))
  const { trial } = choice
  const drafting = captionDraft?.draftingTab === id
  const error = captionDraft?.error?.tab === id ? captionDraft.error.message : null
  return (
    <>
      <div className="flex flex-wrap items-center gap-2 text-sm font-medium text-zinc-700">
        <label htmlFor={`caption-${id}`}>{t('publishing.caption')}</label>
        {choice.ownCaption ? (
          <button type="button" onClick={() => dispatch({ type: 'accountCaption', accountId: id, caption: undefined })} className={`cursor-pointer text-xs ${LINK}`}>
            {t('publishing.formUseShared')}
          </button>
        ) : (
          <span className="text-xs font-normal text-zinc-500">{t('publishing.formSameAsAll')}</span>
        )}
        {captionDraft && (
          <span className="ms-auto">
            <DraftCaptionButton
              drafting={drafting}
              disabled={captionDraft.disabled}
              hasText={choice.ownCaption && choice.caption.trim().length > 0}
              onClick={() => captionDraft.run({ tab: id, platform: choice.target.platform, maxLength: choice.captionMax })}
            />
          </span>
        )}
      </div>
      <textarea
        id={`caption-${id}`}
        aria-label={t('publishing.formCaptionFor', { name })}
        value={choice.caption}
        rows={3}
        placeholder={t('publishing.formCaptionPlaceholder')}
        onChange={(e) => {
          captionDraft?.markEdited(id)
          dispatch({ type: 'accountCaption', accountId: id, caption: e.target.value })
        }}
        className={`mt-1.5 resize-y ${TEXTAREA} ${choice.ownCaption ? '' : 'bg-zinc-50 text-zinc-500'}`}
      />
      {counter(choice.captionLength, choice.captionMax)}
      {error && (
        <div className="mt-2">
          <FormError message={error} />
        </div>
      )}
      {reel && (
        <div className="mt-3 space-y-4 border-t border-zinc-100 pt-4">
          <CoverRow
            reel={reel}
            cover={choice.cover}
            detail={
              choice.ownCover ? (
                <>
                  {' · '}
                  <button type="button" onClick={() => dispatch({ type: 'accountCover', accountId: id, cover: undefined })} className={`cursor-pointer ${LINK}`}>
                    {t('publishing.formUseShared')}
                  </button>
                </>
              ) : (
                ` · ${t('publishing.formSameAsAllInline')}`
              )
            }
            action={choice.target.platform === 'tiktok' ? 'pickFrame' : choice.ownCover ? 'change' : 'choose'}
            onChoose={() => reel.onChoose(id)}
          />
          {choice.target.platform === 'instagram' && (
            <div>
              <Switch label={t('publishing.formTrialReel')} hint={t('publishing.formTrialHint')} checked={trial !== null} onChange={(on) => dispatch({ type: 'trial', accountId: id, trial: on ? { shareIfGood: true } : undefined })} />
              {trial && (
                <div className="mt-3 border-s-2 border-zinc-100 ps-3">
                  <Switch label={t('publishing.formTrialShare')} checked={trial.shareIfGood} onChange={(shareIfGood) => dispatch({ type: 'trial', accountId: id, trial: { shareIfGood } })} />
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </>
  )
}

function Switch({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-6 text-sm">
      <span>
        <span className="block font-medium text-zinc-700">{label}</span>
        {hint && <span className="block text-xs text-zinc-500">{hint}</span>}
      </span>
      <input type="checkbox" role="switch" aria-label={label} checked={checked} onChange={(e) => onChange(e.target.checked)} className={SWITCH} />
    </label>
  )
}

/** One TikTok or YouTube account's settings form, which reports them into the composer's state. */
function SettingsSlot({ brandId, target, media, dispatch }: { brandId: string; target: PublishTarget; media: readonly MediaFacts[]; dispatch: Dispatch<ComposerAction> }) {
  const onChange = useCallback((settings: unknown | null) => dispatch({ type: 'settings', accountId: target.accountId, settings }), [dispatch, target.accountId])
  if (target.platform === 'youtube') return <YoutubeSettingsForm onChange={onChange} />
  const first = media[0]
  const file = first ? { kind: first.kind, durationMs: media.length === 1 ? first.durationMs : null } : null
  return <TiktokSettingsForm brandId={brandId} target={target} media={file} onChange={onChange} />
}
