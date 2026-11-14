import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useState, type FormEvent } from 'react'
import { Choice, OnboardingCard, STEP_PATH, stepGuard } from '#/components/onboarding'
import { Button, Field, FormError } from '#/components/ui'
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
const USE_CASE_OPTIONS: Array<{ value: UseCase; label: string; hint?: string }> = [
  { value: 'creator', label: 'Myself', hint: "I'm the creator" },
  { value: 'manager', label: 'Creators or brands I manage', hint: 'Agency or manager' },
]

const REFERRAL_LABELS: Record<ReferralSource, string> = {
  tiktok: 'TikTok',
  instagram: 'Instagram',
  youtube: 'YouTube',
  x: 'X (Twitter)',
  linkedin: 'LinkedIn',
  search: 'Google or another search engine',
  friend: 'A friend or colleague',
  podcast_newsletter: 'A podcast or newsletter',
  other: 'Somewhere else',
}

function AboutYou() {
  const saved = Route.useLoaderData()
  const navigate = useNavigate()
  const save = useServerFn(saveAboutYou)
  const [displayName, setDisplayName] = useState(saved.displayName)
  const [useCase, setUseCase] = useState<UseCase | null>(saved.useCase)
  const [referralSource, setReferralSource] = useState<ReferralSource | ''>(saved.referralSource ?? '')
  const [referralDetail, setReferralDetail] = useState(saved.referralDetail)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const canContinue = displayName.trim().length > 0 && useCase !== null && referralSource !== ''

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    if (!useCase || !referralSource) return
    setPending(true)
    setError(null)
    try {
      await save({ data: { displayName, useCase, referralSource, referralDetail } })
      await navigate({ to: STEP_PATH.brand })
    } catch {
      setError('Could not save. Try again.')
      setPending(false)
    }
  }

  return (
    <OnboardingCard step="you" title="Welcome to Glendy">
      <form onSubmit={onSubmit} className="space-y-5">
        <Field
          label="Your name"
          name="displayName"
          autoComplete="name"
          maxLength={80}
          autoFocus
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
        />
        <fieldset className="space-y-2">
          <legend className="mb-1.5 text-sm font-medium text-zinc-700">Who are you making content for?</legend>
          {USE_CASE_OPTIONS.map((option) => (
            <Choice
              key={option.value}
              name="useCase"
              checked={useCase === option.value}
              onChange={() => setUseCase(option.value)}
              label={option.label}
              hint={option.hint}
            />
          ))}
        </fieldset>
        <label className="block text-sm">
          <span className="mb-1.5 block font-medium text-zinc-700">How did you hear about Glendy?</span>
          <select
            name="referralSource"
            value={referralSource}
            onChange={(e) => setReferralSource(e.target.value as ReferralSource)}
            className="block h-10 w-full rounded-lg border border-zinc-300 bg-white px-3 text-zinc-900 focus:border-brand-500 focus:ring-2 focus:ring-brand-100 focus:outline-none"
          >
            <option value="" disabled>
              Choose one
            </option>
            {Object.entries(REFERRAL_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        {referralSource === 'other' && (
          <Field
            label="Where? (optional)"
            name="referralDetail"
            maxLength={200}
            value={referralDetail}
            onChange={(e) => setReferralDetail(e.target.value)}
          />
        )}
        <FormError message={error} />
        <Button type="submit" disabled={pending || !canContinue}>
          Continue
        </Button>
      </form>
    </OnboardingCard>
  )
}
