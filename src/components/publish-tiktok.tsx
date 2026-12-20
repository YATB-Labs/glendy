import { useServerFn } from '@tanstack/react-start'
import { useEffect, useState } from 'react'
import type { PublishError } from '#/lib/publish'
import {
  allowsBrandedContent,
  PHOTO_TITLE_MAX,
  BRANDED_CONTENT_POLICY_URL,
  disclosureLabel,
  minutes,
  MUSIC_USAGE_URL,
  PRIVACY_LABEL,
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

const BRANDED_AUDIENCE = 'Branded content is limited to Everyone or Friends.'
const BRANDED_PRIVATE = 'Branded content visibility cannot be set to private.'
const DISCLOSE_HINT = 'You need to indicate if your content promotes yourself, a third party, or both.'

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
  const kind = media?.kind ?? 'video'
  const noun = kind === 'image' ? 'photo' : 'video'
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
        {ERROR_MESSAGE[error]}
      </p>
    )
  }
  if (!creator) return <p className="text-sm text-zinc-500">Checking your TikTok account…</p>

  const label = disclose ? disclosureLabel({ yourBrand, brandedContent }, kind) : null
  const brandedBlocked = privacy ? !allowsBrandedContent(privacy) : !creator.privacyLevels.some(allowsBrandedContent)
  const reason = privacy === 'SELF_ONLY' ? BRANDED_PRIVATE : BRANDED_AUDIENCE
  const interactions = [
    { name: 'Comment', checked: allowComment, disabled: creator.commentDisabled, set: setAllowComment },
    ...(kind === 'video'
      ? [
          { name: 'Duet', checked: allowDuet, disabled: creator.duetDisabled, set: setAllowDuet },
          { name: 'Stitch', checked: allowStitch, disabled: creator.stitchDisabled, set: setAllowStitch },
        ]
      : []),
  ]
  const off = interactions.filter((i) => i.disabled).map((i) => i.name)
  const offNote = (name: string) => `${name} is off for this account in TikTok.`
  const avatar = target.avatarUrl ?? creator.avatarUrl
  return (
    <section aria-label="TikTok settings" className="space-y-6">
      <div className="flex items-center gap-2.5 text-sm">
        {avatar ? (
          <img src={avatar} alt="" referrerPolicy="no-referrer" className="size-6 rounded-full bg-zinc-100 object-cover" />
        ) : (
          <span className="flex size-6 items-center justify-center rounded-full bg-zinc-900 text-[11px] font-semibold text-white">
            {creator.nickname.charAt(0)}
          </span>
        )}
        <p className="text-zinc-600">
          Posting to TikTok as <span className="font-medium text-zinc-900">{creator.nickname}</span>
          {creator.username && <span className="text-zinc-500"> (@{creator.username})</span>}
        </p>
      </div>

      {tooLong && media?.durationMs && (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          This video is {minutes(media.durationMs)} long. {creator.nickname} can post videos up to {minutes(creator.maxDurationSec * 1000)}{' '}
          on TikTok. Pick a shorter one.
        </p>
      )}

      {kind === 'image' && (
        <Field label="Photo title (optional)" value={title} maxLength={PHOTO_TITLE_MAX} onChange={(e) => setTitle(e.target.value)} />
      )}
      {creator.privateOnly && <p className="text-sm text-zinc-600">During TikTok review, use a private account and choose Only me.</p>}
      <Picker
        label={`Who can view this ${noun}`}
        placeholder="Choose who can view"
        value={privacy}
        options={creator.privacyLevels.map((level) => {
          const blocked = brandedContent && !allowsBrandedContent(level)
          const detail = level === 'SELF_ONLY' ? BRANDED_PRIVATE : BRANDED_AUDIENCE
          return {
            value: level,
            label: PRIVACY_LABEL[level],
            disabled: blocked,
            detail: blocked ? detail : undefined,
          }
        })}
        onChange={(value) => setPrivacy(value as TiktokPrivacyLevel)}
      />

      <fieldset>
        <legend className="mb-2 text-sm font-medium text-zinc-700">Allow users to</legend>
        <div className="flex flex-wrap gap-x-6 gap-y-2">
          {interactions.map((i) => (
            <Check key={i.name} label={i.name} checked={i.checked} disabled={i.disabled} title={offNote(i.name)} onChange={i.set} />
          ))}
        </div>
        {off.length > 0 && <p className="mt-2 text-xs text-zinc-500">{off.map(offNote).join(' ')}</p>}
      </fieldset>

      {kind === 'image' && <Check label="Add recommended music" checked={autoAddMusic} onChange={setAutoAddMusic} />}

      <fieldset className="space-y-3">
        <legend className="sr-only">Content disclosure</legend>
        <label className="flex cursor-pointer items-start justify-between gap-6 text-sm">
          <span>
            <span className="block font-medium text-zinc-700">Disclose {noun} content</span>
            <span className="mt-0.5 block text-zinc-500">Turn on if this {noun} promotes you, a brand, a product or a service.</span>
          </span>
          <input
            type="checkbox"
            role="switch"
            aria-label={`Disclose ${noun} content`}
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
              <Check label="Your brand" checked={yourBrand} onChange={setYourBrand} />
              <p className="ml-6 text-xs text-zinc-500">You are promoting yourself or your own business.</p>
            </div>
            <div>
              <Check
                label="Branded content"
                checked={brandedContent}
                disabled={brandedBlocked}
                title={reason}
                onChange={setBrandedContent}
              />
              <p className="ml-6 text-xs text-zinc-500">{brandedBlocked ? reason : 'You are promoting another brand or a third party.'}</p>
            </div>
            {label ? (
              <p role="status" className="border-t border-zinc-100 pt-3 text-sm font-medium text-zinc-800">
                {label}
              </p>
            ) : (
              <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">{DISCLOSE_HINT}</p>
            )}
          </div>
        )}
      </fieldset>
    </section>
  )
}

export function TiktokConsent({ branded }: { branded: boolean }) {
  return (
    <p className="mt-5 text-sm text-zinc-600">
      By posting, you agree to TikTok's{' '}
      {branded && (
        <>
          <a href={BRANDED_CONTENT_POLICY_URL} target="_blank" rel="noreferrer" className="text-zinc-700 underline underline-offset-2">
            Branded Content Policy
          </a>{' '}
          and{' '}
        </>
      )}
      <a href={MUSIC_USAGE_URL} target="_blank" rel="noreferrer" className="text-zinc-700 underline underline-offset-2">
        Music Usage Confirmation
      </a>
      .
    </p>
  )
}

/** The lock on a TikTok chip while TikTok reviews the app. */
export const LockGlyph = () => (
  <svg aria-hidden viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="mr-1 inline-block align-[-1px]">
    <rect x="3" y="7" width="10" height="7" rx="2" />
    <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
  </svg>
)

/** Glendy's speech bubble over a locked TikTok chip: the chip's `group` shows it on hover or keyboard focus, `open` on a tap. */
export function TiktokReviewBubble({ id, open }: { id: string; open: boolean }) {
  return (
    <span
      id={id}
      role="tooltip"
      className={`absolute bottom-full left-0 z-20 mb-2.5 w-64 max-w-[calc(100vw-2rem)] items-start gap-2.5 rounded-2xl border border-zinc-200 bg-white p-3 text-left shadow-lg group-hover:flex group-has-[:focus-visible]:flex motion-safe:animate-flyout-in ${open ? 'flex' : 'hidden'}`}
    >
      <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 ring-1 ring-brand-100">
        <GlendyMark size={28} mood="idle" />
      </span>
      <span className="min-w-0 text-sm text-zinc-700">
        <span aria-hidden className="block text-xs font-semibold text-brand-700">{siteConfig.name}</span>
        Posting to TikTok is unavailable while TikTok reviews our app. You can still post to Instagram and Facebook.
      </span>
      <span aria-hidden className="absolute top-full left-6 size-3 -translate-y-1/2 rotate-45 border-r border-b border-zinc-200 bg-white" />
    </span>
  )
}
