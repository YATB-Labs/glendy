import { useServerFn } from '@tanstack/react-start'
import { useEffect, useState } from 'react'
import type { PublishError } from '#/lib/publish'
import {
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
import { ERROR_MESSAGE, type SettingsFormProps } from './publish'

const BRANDED_PRIVATE = 'Branded content visibility cannot be set to private.'
const DISCLOSE_HINT = 'You need to indicate if your content promotes yourself, a third party, or both.'

function Check({
  label,
  checked,
  disabled,
  note,
  onChange,
}: {
  label: string
  checked: boolean
  disabled?: boolean
  note?: string
  onChange: (checked: boolean) => void
}) {
  return (
    <label className={`flex items-start gap-2 text-sm ${disabled ? 'text-zinc-400' : ''}`} title={disabled ? note : undefined}>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 size-4 accent-brand-600"
      />
      <span>
        {label}
        {disabled && note && <span className="block text-xs">{note}</span>}
      </span>
    </label>
  )
}

/** TikTok's Direct Post settings, as its Content Sharing Guidelines require them. */
export function TiktokSettingsForm({ brandId, target, media, onChange }: SettingsFormProps) {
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
  const parsed = tiktokSettings.safeParse({
    privacyLevel: privacy || undefined,
    allowComment,
    allowDuet,
    allowStitch,
    disclose,
    yourBrand,
    brandedContent,
  })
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

  const label = disclose ? disclosureLabel({ yourBrand, brandedContent }) : null
  return (
    <section aria-label="TikTok settings" className="space-y-5 rounded-xl border border-zinc-200 p-4">
      <div className="flex items-center gap-3">
        {creator.avatarUrl ? (
          <img src={creator.avatarUrl} alt="" referrerPolicy="no-referrer" className="size-10 rounded-full bg-zinc-100" />
        ) : (
          <span className="size-10 rounded-full bg-zinc-100" />
        )}
        <p className="text-sm">
          Posting to TikTok as <span className="font-semibold">{creator.nickname}</span>
          {creator.username && <span className="text-zinc-500"> (@{creator.username})</span>}
        </p>
      </div>

      {tooLong && media?.durationMs && (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          This video is {minutes(media.durationMs)} long. {creator.nickname} can post videos up to{' '}
          {minutes(creator.maxDurationSec * 1000)} on TikTok. Pick a shorter one.
        </p>
      )}

      <label className="block text-sm">
        <span className="mb-1.5 block font-semibold">Who can view this video</span>
        <select
          value={privacy}
          onChange={(e) => {
            const level = e.target.value as TiktokPrivacyLevel
            setPrivacy(level)
            // Branded content can't be private, so choosing "Only me" turns it off rather than leaving it stuck.
            if (level === 'SELF_ONLY') setBrandedContent(false)
          }}
          className="block h-10 w-full rounded-lg border border-zinc-300 bg-white px-3 focus:border-brand-500 focus:ring-2 focus:ring-brand-100 focus:outline-none"
        >
          <option value="" disabled>
            Choose who can view
          </option>
          {creator.privacyLevels.map((level) => (
            <option
              key={level}
              value={level}
              disabled={level === 'SELF_ONLY' && disclose && brandedContent}
              title={level === 'SELF_ONLY' && disclose && brandedContent ? BRANDED_PRIVATE : undefined}
            >
              {PRIVACY_LABEL[level]}
              {level === 'SELF_ONLY' && disclose && brandedContent ? ` (${BRANDED_PRIVATE})` : ''}
            </option>
          ))}
        </select>
      </label>

      <fieldset className="space-y-2">
        <legend className="mb-1.5 text-sm font-semibold">Allow users to</legend>
        <Check
          label="Comment"
          checked={allowComment}
          disabled={creator.commentDisabled}
          note="Comments are off for this account in TikTok."
          onChange={setAllowComment}
        />
        <Check
          label="Duet"
          checked={allowDuet}
          disabled={creator.duetDisabled}
          note="Duet is off for this account in TikTok."
          onChange={setAllowDuet}
        />
        <Check
          label="Stitch"
          checked={allowStitch}
          disabled={creator.stitchDisabled}
          note="Stitch is off for this account in TikTok."
          onChange={setAllowStitch}
        />
      </fieldset>

      <fieldset className="space-y-3">
        <legend className="sr-only">Content disclosure</legend>
        <label className="flex items-center justify-between gap-3 text-sm">
          <span>
            <span className="block font-semibold">Disclose video content</span>
            <span className="block text-zinc-600">Turn on to disclose that this video promotes goods or services in exchange for something of value.</span>
          </span>
          <input
            type="checkbox"
            role="switch"
            aria-label="Disclose video content"
            checked={disclose}
            onChange={(e) => {
              setDisclose(e.target.checked)
              if (!e.target.checked) {
                setYourBrand(false)
                setBrandedContent(false)
              }
            }}
            className="size-5 shrink-0 accent-brand-600"
          />
        </label>
        {disclose && (
          <div className="space-y-2 rounded-lg bg-zinc-50 p-3">
            <Check label="Your brand" checked={yourBrand} onChange={setYourBrand} />
            <p className="-mt-1 ml-6 text-xs text-zinc-600">You are promoting yourself or your own business.</p>
            <Check
              label="Branded content"
              checked={brandedContent}
              disabled={privacy === 'SELF_ONLY'}
              note={BRANDED_PRIVATE}
              onChange={setBrandedContent}
            />
            <p className="-mt-1 ml-6 text-xs text-zinc-600">You are promoting another brand or a third party.</p>
            {label ? (
              <p role="status" className="text-sm font-medium text-zinc-800">
                {label}
              </p>
            ) : (
              <p className="text-sm text-amber-800">{DISCLOSE_HINT}</p>
            )}
          </div>
        )}
      </fieldset>

      <p className="text-xs text-zinc-600">
        By posting, you agree to TikTok's{' '}
        {disclose && brandedContent && (
          <>
            <a href={BRANDED_CONTENT_POLICY_URL} target="_blank" rel="noreferrer" className="underline">
              Branded Content Policy
            </a>{' '}
            and{' '}
          </>
        )}
        <a href={MUSIC_USAGE_URL} target="_blank" rel="noreferrer" className="underline">
          Music Usage Confirmation
        </a>
        .
      </p>
    </section>
  )
}
