import { useEffect, useState } from 'react'
import { useI18n } from '#/i18n/react'
import type { PlainKey } from '#/i18n/translate'
import { ANGLE_BRACKETS } from '#/lib/publish-rules'
import { YOUTUBE_GUIDELINES_URL, YOUTUBE_PRIVACY, YOUTUBE_TERMS_URL, YOUTUBE_TITLE_MAX, youtubeSettings, type YoutubePrivacy } from '#/lib/youtube-publish'
import { Field, Picker } from './ui'

const PRIVACY_LABEL = {
  public: 'publishing.youtubePublic',
  unlisted: 'publishing.youtubeUnlisted',
  private: 'publishing.youtubePrivate',
} as const satisfies Record<YoutubePrivacy, PlainKey>

/** A Short's settings: what YouTube has every app that uploads let the creator set. */
export function YoutubeSettingsForm({ onChange }: { /** The settings once every required choice is made, else null. */ onChange: (settings: unknown | null) => void }) {
  const { t } = useI18n()
  const [title, setTitle] = useState('')
  const [privacy, setPrivacy] = useState<YoutubePrivacy>('public')
  const [kids, setKids] = useState<'' | 'yes' | 'no'>('')
  const parsed = youtubeSettings.safeParse({ title, privacyStatus: privacy, madeForKids: kids ? kids === 'yes' : undefined })
  // Compared as text, so the page hears about a change once rather than on every render.
  const settings = JSON.stringify(parsed.success ? parsed.data : null)
  useEffect(() => onChange(JSON.parse(settings)), [onChange, settings])
  return (
    <section aria-label={t('publishing.youtubeSettings')} className="space-y-6">
      <div>
        <Field label={t('publishing.youtubeTitle')} value={title} maxLength={YOUTUBE_TITLE_MAX} dir="auto" onChange={(e) => setTitle(e.target.value)} />
        {ANGLE_BRACKETS.test(title) && (
          <p role="alert" className="mt-1.5 text-xs text-red-700">
            {t('publishing.youtubeTitleBrackets')}
          </p>
        )}
      </div>
      <Picker
        label={t('publishing.youtubeVisibility')}
        value={privacy}
        options={YOUTUBE_PRIVACY.map((value) => ({ value, label: t(PRIVACY_LABEL[value]) }))}
        onChange={(value) => setPrivacy(value as YoutubePrivacy)}
      />
      <Picker
        label={t('publishing.youtubeAudience')}
        placeholder={t('publishing.youtubeAudienceChoose')}
        value={kids}
        options={[
          { value: 'no', label: t('publishing.youtubeNotKids') },
          { value: 'yes', label: t('publishing.youtubeKids') },
        ]}
        onChange={(value) => setKids(value as 'yes' | 'no')}
      />
    </section>
  )
}

/** What YouTube has every upload certify, beside the Post button. */
export function YoutubeConsent() {
  const { rich } = useI18n()
  const link = (href: string) => (words: string) => (
    <a href={href} target="_blank" rel="noreferrer" className="text-zinc-700 underline underline-offset-2">
      {words}
    </a>
  )
  return <p className="mt-5 text-sm text-zinc-600">{rich('publishing.youtubeConsent', { guidelines: link(YOUTUBE_GUIDELINES_URL), terms: link(YOUTUBE_TERMS_URL) })}</p>
}
