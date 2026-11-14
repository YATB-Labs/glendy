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
        className="size-4 rounded accent-brand-600"
      />
      {label}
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
  const interactions = [
    { name: 'Comment', checked: allowComment, disabled: creator.commentDisabled, set: setAllowComment },
    { name: 'Duet', checked: allowDuet, disabled: creator.duetDisabled, set: setAllowDuet },
    { name: 'Stitch', checked: allowStitch, disabled: creator.stitchDisabled, set: setAllowStitch },
  ]
  const off = interactions.filter((i) => i.disabled).map((i) => i.name)
  const offNote = (name: string) => `${name} is off for this account in TikTok.`
  return (
    <section aria-label="TikTok settings" className="space-y-6">
      <div className="flex items-center gap-2.5 text-sm">
        {creator.avatarUrl ? (
          <img src={creator.avatarUrl} alt="" referrerPolicy="no-referrer" className="size-6 rounded-full bg-zinc-100 object-cover" />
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
          This video is {minutes(media.durationMs)} long. {creator.nickname} can post videos up to{' '}
          {minutes(creator.maxDurationSec * 1000)} on TikTok. Pick a shorter one.
        </p>
      )}

      <label className="block text-sm">
        <span className="mb-1.5 block font-medium text-zinc-700">Who can view this video</span>
        <select
          value={privacy}
          onChange={(e) => {
            const level = e.target.value as TiktokPrivacyLevel
            setPrivacy(level)
            // Branded content can't be private, so choosing "Only me" turns it off rather than leaving it stuck.
            if (level === 'SELF_ONLY') setBrandedContent(false)
          }}
          className={`block h-10 w-full rounded-lg border border-zinc-300 bg-white px-3 focus:border-brand-500 focus:ring-2 focus:ring-brand-100 focus:outline-none ${privacy ? 'text-zinc-900' : 'text-zinc-500'}`}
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

      <fieldset>
        <legend className="mb-2 text-sm font-medium text-zinc-700">Allow users to</legend>
        <div className="flex flex-wrap gap-x-6 gap-y-2">
          {interactions.map((i) => (
            <Check key={i.name} label={i.name} checked={i.checked} disabled={i.disabled} title={offNote(i.name)} onChange={i.set} />
          ))}
        </div>
        {off.length > 0 && <p className="mt-2 text-xs text-zinc-500">{off.map(offNote).join(' ')}</p>}
      </fieldset>

      <fieldset className="space-y-3">
        <legend className="sr-only">Content disclosure</legend>
        <label className="flex cursor-pointer items-start justify-between gap-6 text-sm">
          <span>
            <span className="block font-medium text-zinc-700">Disclose video content</span>
            <span className="mt-0.5 block text-zinc-500">
              Turn on to disclose that this video promotes goods or services in exchange for something of value.
            </span>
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
            className="relative mt-0.5 h-5 w-9 shrink-0 cursor-pointer appearance-none rounded-full bg-zinc-300 transition-colors before:absolute before:top-0.5 before:left-0.5 before:size-4 before:rounded-full before:bg-white before:shadow-sm before:transition-transform checked:bg-brand-600 checked:before:translate-x-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 motion-reduce:transition-none motion-reduce:before:transition-none"
          />
        </label>
        {disclose && (
          <div className="space-y-3 rounded-lg border border-zinc-200 p-4">
            <div>
              <Check label="Your brand" checked={yourBrand} onChange={setYourBrand} />
              <p className="ml-6 text-xs text-zinc-500">You are promoting yourself or your own business.</p>
            </div>
            <div>
              <Check
                label="Branded content"
                checked={brandedContent}
                disabled={privacy === 'SELF_ONLY'}
                title={BRANDED_PRIVATE}
                onChange={setBrandedContent}
              />
              <p className="ml-6 text-xs text-zinc-500">
                {privacy === 'SELF_ONLY' ? BRANDED_PRIVATE : 'You are promoting another brand or a third party.'}
              </p>
            </div>
            {label ? (
              <p role="status" className="border-t border-zinc-100 pt-3 text-sm font-medium text-zinc-800">
                {label}
              </p>
            ) : (
              <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">{DISCLOSE_HINT}</p>
            )}
          </div>
        )}
      </fieldset>

      <p className="text-xs text-zinc-500">
        By posting, you agree to TikTok's{' '}
        {disclose && brandedContent && (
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
    </section>
  )
}
