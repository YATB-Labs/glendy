import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useState, type FormEvent } from 'react'
import { Choice, OnboardingCard, STEP_PATH, stepGuard } from '#/components/onboarding'
import { Button, CHECKBOX, Field, FormError, Picker } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import type { PlainKey } from '#/i18n/translate'
import type { ReferralSource, UseCase } from '#/server/db/schema'
import { getOnboardingAnswers, saveAboutYou } from '#/server/onboarding'

export const Route = createFileRoute('/onboarding/you')({
  beforeLoad: ({ context }) => stepGuard('you', context.viewer),
  loader: () => getOnboardingAnswers(),
  // Each visit shows what is saved now, not what was cached before the previous step saved.
  gcTime: 0,
  component: AboutYou,
})

// 'exploring' is no longer offered, but stays a valid use case for the profiles that chose it.
const USE_CASE_OPTIONS = [
  { value: 'creator', label: 'onboarding.useCaseCreator', hint: 'onboarding.useCaseCreatorHint' },
  { value: 'manager', label: 'onboarding.useCaseManager', hint: 'onboarding.useCaseManagerHint' },
] as const satisfies readonly { value: UseCase; label: PlainKey; hint: PlainKey }[]

// A platform's name is the same in every language; the rest are keys.
const REFERRAL_LABELS: Record<ReferralSource, { name: string } | { key: PlainKey }> = {
  tiktok: { name: 'TikTok' },
  instagram: { name: 'Instagram' },
  youtube: { name: 'YouTube' },
  x: { name: 'X (Twitter)' },
  linkedin: { name: 'LinkedIn' },
  search: { key: 'onboarding.referralSearch' },
  friend: { key: 'onboarding.referralFriend' },
  podcast_newsletter: { key: 'onboarding.referralPodcast' },
  other: { key: 'onboarding.referralOther' },
}

function AboutYou() {
  const { t } = useI18n()
  const saved = Route.useLoaderData()
  const navigate = useNavigate()
  const save = useServerFn(saveAboutYou)
  const [displayName, setDisplayName] = useState(saved.displayName)
  const [useCase, setUseCase] = useState<UseCase | null>(saved.useCase)
  const [referralSource, setReferralSource] = useState<ReferralSource | ''>(saved.referralSource ?? '')
  const [referralDetail, setReferralDetail] = useState(saved.referralDetail)
  const [productUpdates, setProductUpdates] = useState(saved.productUpdates)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const canContinue = displayName.trim().length > 0 && useCase !== null && referralSource !== ''

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    if (!useCase || !referralSource) return
    setPending(true)
    setError(null)
    try {
      await save({ data: { displayName, useCase, referralSource, referralDetail, productUpdates: productUpdates ?? undefined } })
      await navigate({ to: STEP_PATH.brand })
    } catch {
      setError(t('onboarding.saveFailed'))
      setPending(false)
    }
  }

  return (
    <OnboardingCard step="you" title={t('onboarding.youTitle')}>
      <form onSubmit={onSubmit} className="space-y-5">
        <Field
          label={t('onboarding.yourName')}
          name="displayName"
          autoComplete="name"
          maxLength={80}
          autoFocus
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
        />
        <fieldset className="space-y-2">
          <legend className="mb-1.5 text-sm font-medium text-zinc-700">{t('onboarding.useCaseQuestion')}</legend>
          {USE_CASE_OPTIONS.map((option) => (
            <Choice
              key={option.value}
              name="useCase"
              checked={useCase === option.value}
              onChange={() => setUseCase(option.value)}
              label={t(option.label)}
              hint={t(option.hint)}
            />
          ))}
        </fieldset>
        <Picker
          label={t('onboarding.referralQuestion')}
          placeholder={t('onboarding.referralPlaceholder')}
          value={referralSource}
          options={Object.entries(REFERRAL_LABELS).map(([value, label]) => ({ value, label: 'key' in label ? t(label.key) : label.name }))}
          onChange={(value) => setReferralSource(value as ReferralSource)}
        />
        {referralSource === 'other' && (
          <Field
            label={t('onboarding.referralDetail')}
            name="referralDetail"
            maxLength={200}
            value={referralDetail}
            onChange={(e) => setReferralDetail(e.target.value)}
          />
        )}
        {productUpdates !== null && (
          <label className="flex cursor-pointer items-center gap-2.5 text-sm text-zinc-700">
            <input type="checkbox" name="productUpdates" checked={productUpdates} onChange={(e) => setProductUpdates(e.target.checked)} className={CHECKBOX} />
            {t('onboarding.productUpdates')}
          </label>
        )}
        <FormError message={error} />
        <Button type="submit" disabled={pending || !canContinue}>
          {t('common.continue')}
        </Button>
      </form>
    </OnboardingCard>
  )
}
