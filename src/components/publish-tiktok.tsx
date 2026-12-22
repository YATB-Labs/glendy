import { useServerFn } from '@tanstack/react-start'
import { useEffect, useState } from 'react'
import { useI18n } from '#/i18n/react'
import type { PlainKey } from '#/i18n/translate'
import type { PublishError } from '#/lib/publish'
import {
  allowsBrandedContent,
  PHOTO_TITLE_MAX,
  BRANDED_CONTENT_POLICY_URL,
  disclosureLabel,
  minutes,
  MUSIC_USAGE_URL,
  tiktokSettings,
  type TiktokCreator,
  type TiktokPrivacyLevel,
} from '#/lib/tiktok-publish'
import { getTiktokCreatorInfo } from '#/server/publish/functions'
import type { MediaView } from '#/server/publish/media'
import type { PublishTarget } from '#/server/publish/jobs'
import { siteConfig } from '#/lib/site'
import { GlendyMark } from './glendy-mark'
import { ERROR_MESSAGE } from './publish'
import { CHECKBOX, Field, Picker, SWITCH } from './ui'

const PRIVACY_LABEL = {
  PUBLIC_TO_EVERYONE: 'publishing.tiktokEveryone',
  MUTUAL_FOLLOW_FRIENDS: 'publishing.tiktokFriends',
  FOLLOWER_OF_CREATOR: 'publishing.tiktokFollowers',
  SELF_ONLY: 'publishing.tiktokOnlyMe',
} as const satisfies Record<TiktokPrivacyLevel, PlainKey>

function Check({
  label,
  checked,
  disabled,
  title,
  onChange,
}: {
  label: string
  checked: boolean
  disabled?: boolean
  title?: string
  onChange: (checked: boolean) => void
}) {
  return (
    <label
      className={`inline-flex items-center gap-2 text-sm ${disabled ? 'cursor-not-allowed text-zinc-400' : 'cursor-pointer text-zinc-800'}`}
      title={disabled ? title : undefined}
    >
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className={CHECKBOX}
      />
      {label}
    </label>
  )
}

/** TikTok's Direct Post settings, as its Content Sharing Guidelines require them: a video's, or a photo post's, which
 *  allows comments only (no Duet or Stitch) and can add TikTok's recommended music. */
export function TiktokSettingsForm({
  brandId,
  target,
  media,
  onChange,
}: {
  brandId: string
  target: PublishTarget
  /** The file to post, or for a carousel, the kind its slides are: photos. */
  media: Pick<MediaView, 'kind' | 'durationMs'> | null
  /** The settings once every required choice is made, else null. */
  onChange: (settings: unknown | null) => void
}) {
  const { t, rich } = useI18n()
  const kind = media?.kind ?? 'video'
  const loadCreator = useServerFn(getTiktokCreatorInfo)
  const [creator, setCreator] = useState<TiktokCreator | null>(null)
  const [error, setError] = useState<PublishError | null>(null)
  const [privacy, setPrivacy] = useState<TiktokPrivacyLevel | ''>('')
  const [allowComment, setAllowComment] = useState(false)
  const [allowDuet, setAllowDuet] = useState(false)
  const [allowStitch, setAllowStitch] = useState(false)
  const [disclose, setDisclose] = useState(false)
  const [yourBrand, setYourBrand] = useState(false)
  const [brandedContent, setBrandedContent] = useState(false)
  const [title, setTitle] = useState('')
  const [autoAddMusic, setAutoAddMusic] = useState(true)

  useEffect(() => {
    let live = true
    loadCreator({ data: { brandId, accountId: target.accountId } })
      .then((result) => {
        if (!live) return
        if (result.ok) setCreator(result.creator)
        else setError(result.error)
      })
      .catch(() => live && setError('platform_unavailable'))
    return () => {
      live = false
    }
  }, [loadCreator, target.accountId, brandId])

  const tooLong = Boolean(creator && media?.durationMs && media.durationMs > creator.maxDurationSec * 1000)
  const common = { privacyLevel: privacy || undefined, allowComment, disclose, yourBrand, brandedContent }
  const parsed = tiktokSettings.safeParse(
    kind === 'image' ? { kind, ...common, title: title || undefined, autoAddMusic } : { kind, ...common, allowDuet, allowStitch },
  )
  // Compared as text, so the page hears about a change once rather than on every render.
  const settings = JSON.stringify(creator && !tooLong && parsed.success ? parsed.data : null)
  useEffect(() => onChange(JSON.parse(settings)), [onChange, settings])

  if (error) {
    return (
      <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
        {t(ERROR_MESSAGE[error])}
      </p>
    )
  }
  if (!creator) return <p className="text-sm text-zinc-500">{t('publishing.tiktokChecking')}</p>

  const label = disclose ? disclosureLabel({ yourBrand, brandedContent }, kind) : null
  const brandedBlocked = privacy ? !allowsBrandedContent(privacy) : !creator.privacyLevels.some(allowsBrandedContent)
  const reason = t(privacy === 'SELF_ONLY' ? 'publishing.tiktokBrandedPrivate' : 'publishing.tiktokBrandedAudience')
  const interactions = [
    { name: 'publishing.tiktokComment' as const, offNote: 'publishing.tiktokCommentOff' as const, checked: allowComment, disabled: creator.commentDisabled, set: setAllowComment },
    ...(kind === 'video'
      ? [
          { name: 'publishing.tiktokDuet' as const, offNote: 'publishing.tiktokDuetOff' as const, checked: allowDuet, disabled: creator.duetDisabled, set: setAllowDuet },
          { name: 'publishing.tiktokStitch' as const, offNote: 'publishing.tiktokStitchOff' as const, checked: allowStitch, disabled: creator.stitchDisabled, set: setAllowStitch },
        ]
      : []),
  ]
  const off = interactions.filter((i) => i.disabled)
  const avatar = target.avatarUrl ?? creator.avatarUrl
  return (
    <section aria-label={t('publishing.tiktokSettings')} className="space-y-6">
      <div className="flex items-center gap-2.5 text-sm">
        {avatar ? (
          <img src={avatar} alt="" referrerPolicy="no-referrer" className="size-6 rounded-full bg-zinc-100 object-cover" />
        ) : (
          <span className="flex size-6 items-center justify-center rounded-full bg-zinc-900 text-[11px] font-semibold text-white">
            {creator.nickname.charAt(0)}
          </span>
        )}
        <p className="text-zinc-600">
          {rich('publishing.tiktokPostingAs', {
            account: (
              <>
                <span className="font-medium text-zinc-900">{creator.nickname}</span>
                {creator.username && <span className="text-zinc-500"> (<bdi>@{creator.username}</bdi>)</span>}
              </>
            ),
          })}
        </p>
      </div>

      {tooLong && media?.durationMs && (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {t('publishing.tiktokTooLong', { length: minutes(media.durationMs), name: creator.nickname, max: minutes(creator.maxDurationSec * 1000) })}
        </p>
      )}

      {kind === 'image' && (
        <Field label={t('publishing.tiktokPhotoTitle')} value={title} maxLength={PHOTO_TITLE_MAX} onChange={(e) => setTitle(e.target.value)} />
      )}
      {creator.privateOnly && <p className="text-sm text-zinc-600">{t('publishing.tiktokReviewPrivate')}</p>}
      <Picker
        label={t(kind === 'image' ? 'publishing.tiktokViewPhoto' : 'publishing.tiktokViewVideo')}
        placeholder={t('publishing.tiktokChooseViewer')}
        value={privacy}
        options={creator.privacyLevels.map((level) => {
          const blocked = brandedContent && !allowsBrandedContent(level)
          const detail = t(level === 'SELF_ONLY' ? 'publishing.tiktokBrandedPrivate' : 'publishing.tiktokBrandedAudience')
          return {
            value: level,
            label: t(PRIVACY_LABEL[level]),
            disabled: blocked,
            detail: blocked ? detail : undefined,
          }
        })}
        onChange={(value) => setPrivacy(value as TiktokPrivacyLevel)}
      />

      <fieldset>
        <legend className="mb-2 text-sm font-medium text-zinc-700">{t('publishing.tiktokAllow')}</legend>
        <div className="flex flex-wrap gap-x-6 gap-y-2">
          {interactions.map((i) => (
            <Check key={i.name} label={t(i.name)} checked={i.checked} disabled={i.disabled} title={t(i.offNote)} onChange={i.set} />
          ))}
        </div>
        {off.length > 0 && <p className="mt-2 text-xs text-zinc-500">{off.map((i) => t(i.offNote)).join(' ')}</p>}
      </fieldset>

      {kind === 'image' && <Check label={t('publishing.tiktokMusic')} checked={autoAddMusic} onChange={setAutoAddMusic} />}

      <fieldset className="space-y-3">
        <legend className="sr-only">{t('publishing.tiktokDisclosure')}</legend>
        <label className="flex cursor-pointer items-start justify-between gap-6 text-sm">
          <span>
            <span className="block font-medium text-zinc-700">{t(kind === 'image' ? 'publishing.tiktokDisclosePhoto' : 'publishing.tiktokDiscloseVideo')}</span>
            <span className="mt-0.5 block text-zinc-500">{t(kind === 'image' ? 'publishing.tiktokPromotesPhoto' : 'publishing.tiktokPromotesVideo')}</span>
          </span>
          <input
            type="checkbox"
            role="switch"
            aria-label={t(kind === 'image' ? 'publishing.tiktokDisclosePhoto' : 'publishing.tiktokDiscloseVideo')}
            checked={disclose}
            onChange={(e) => {
              setDisclose(e.target.checked)
              if (!e.target.checked) {
                setYourBrand(false)
                setBrandedContent(false)
              }
            }}
            className={`mt-0.5 ${SWITCH}`}
          />
        </label>
        {disclose && (
          <div className="space-y-3 rounded-2xl border border-zinc-200 p-4">
            <div>
              <Check label={t('publishing.tiktokYourBrand')} checked={yourBrand} onChange={setYourBrand} />
              <p className="ms-6 text-xs text-zinc-500">{t('publishing.tiktokYourBrandHint')}</p>
            </div>
            <div>
              <Check
                label={t('publishing.tiktokBranded')}
                checked={brandedContent}
                disabled={brandedBlocked}
                title={reason}
                onChange={setBrandedContent}
              />
              <p className="ms-6 text-xs text-zinc-500">{brandedBlocked ? reason : t('publishing.tiktokBrandedHint')}</p>
            </div>
            {label ? (
              <p role="status" className="border-t border-zinc-100 pt-3 text-sm font-medium text-zinc-800">
                {t(label)}
              </p>
            ) : (
              <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">{t('publishing.tiktokDiscloseHint')}</p>
            )}
          </div>
        )}
      </fieldset>
    </section>
  )
}

export function TiktokConsent({ branded }: { branded: boolean }) {
  const { rich } = useI18n()
  const link = (href: string) => (words: string) => (
    <a href={href} target="_blank" rel="noreferrer" className="text-zinc-700 underline underline-offset-2">
      {words}
    </a>
  )
  const music = link(MUSIC_USAGE_URL)
  return (
    <p className="mt-5 text-sm text-zinc-600">
      {branded ? rich('publishing.tiktokConsentBranded', { policy: link(BRANDED_CONTENT_POLICY_URL), music }) : rich('publishing.tiktokConsent', { music })}
    </p>
  )
}

/** The lock on a TikTok chip while TikTok reviews the app. */
export const LockGlyph = () => (
  <svg aria-hidden viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="me-1 inline-block align-[-1px]">
    <rect x="3" y="7" width="10" height="7" rx="2" />
    <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
  </svg>
)

/** Glendy's speech bubble over a locked TikTok chip: the chip's `group` shows it on hover or keyboard focus, `open` on a tap. */
export function TiktokReviewBubble({ id, open }: { id: string; open: boolean }) {
  const { t } = useI18n()
  return (
    <span
      id={id}
      role="tooltip"
      className={`absolute bottom-full start-0 z-20 mb-2.5 w-64 max-w-[calc(100vw-2rem)] items-start gap-2.5 rounded-2xl border border-zinc-200 bg-white p-3 text-start shadow-lg group-hover:flex group-has-[:focus-visible]:flex motion-safe:animate-flyout-in ${open ? 'flex' : 'hidden'}`}
    >
      <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 ring-1 ring-brand-100">
        <GlendyMark size={28} mood="idle" />
      </span>
      <span className="min-w-0 text-sm text-zinc-700">
        <span aria-hidden className="block text-xs font-semibold text-brand-700">{siteConfig.name}</span>
        {t('publishing.tiktokUnavailable')}
      </span>
      <span aria-hidden className="absolute top-full start-6 size-3 -translate-y-1/2 rotate-45 rtl:-rotate-45 border-e border-b border-zinc-200 bg-white" />
    </span>
  )
}
