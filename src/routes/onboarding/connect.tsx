import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useState } from 'react'
import { OnboardingCard, STEP_PATH, stepGuard } from '#/components/onboarding'
import { Button, FormError } from '#/components/ui'
import { completeOnboarding, getOnboardingAnswers } from '#/server/onboarding'

export const Route = createFileRoute('/onboarding/connect')({
  beforeLoad: ({ context }) => stepGuard('connect', context.viewer),
  loader: () => getOnboardingAnswers(),
  gcTime: 0,
  component: ConnectAccounts,
})

function ConnectAccounts() {
  const saved = Route.useLoaderData()
  const navigate = useNavigate()
  const complete = useServerFn(completeOnboarding)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function finish() {
    setPending(true)
    setError(null)
    try {
      await complete()
      await navigate({ to: '/app' })
    } catch {
      setError('Could not save. Try again.')
      setPending(false)
    }
  }

  return (
    <OnboardingCard step="connect" title={saved.brandName ? `Connect ${saved.brandName}'s accounts` : 'Connect your accounts'}>
      <div className="space-y-5">
        <p className="rounded-lg border border-dashed border-zinc-300 p-4 text-sm text-zinc-600">
          Account connections are coming soon.
        </p>
        <FormError message={error} />
        <div className="flex gap-3">
          <Button type="button" variant="secondary" onClick={() => navigate({ to: STEP_PATH.brand })} disabled={pending}>
            Back
          </Button>
          <Button type="button" onClick={finish} disabled={pending}>
            Continue
          </Button>
        </div>
      </div>
    </OnboardingCard>
  )
}
