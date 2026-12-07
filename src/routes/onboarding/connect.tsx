import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useState } from 'react'
import { ConnectCard, parseConnectReturn } from '#/components/connect-card'
import { OnboardingCard, STEP_PATH, stepGuard } from '#/components/onboarding'
import { Button, FormError } from '#/components/ui'
import { completeOnboarding, getConnectStep } from '#/server/onboarding'
import { siteConfig } from '#/lib/site'

export const Route = createFileRoute('/onboarding/connect')({
  validateSearch: parseConnectReturn,
  beforeLoad: ({ context }) => stepGuard('connect', context.viewer),
  loader: () => getConnectStep(),
  gcTime: 0,
  component: ConnectAccounts,
})

function ConnectAccounts() {
  const { brand, platforms, options, connections } = Route.useLoaderData()
  const result = Route.useSearch()
  const navigate = useNavigate()
  const complete = useServerFn(completeOnboarding)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function finish() {
    setPending(true)
    setError(null)
    try {
      await complete()
      await navigate({ to: '/posts' })
    } catch {
      setError('Could not save. Try again.')
      setPending(false)
    }
  }

  return (
    <OnboardingCard
      step="connect"
      title={`Connect ${brand.name}'s accounts`}
      subtitle={
        platforms.length > 0 ? `${siteConfig.name} reads your posts to learn what works. Connect one now, or skip and add it later under Accounts.` : undefined
      }
    >
      <div className="space-y-5">
        {platforms.length === 0 ? (
          <p className="rounded-2xl border-2 border-dashed border-zinc-200 p-4 text-sm text-zinc-600">
            Account connections are coming soon.
          </p>
        ) : (
          platforms.map((platform) => (
            <ConnectCard
              key={platform}
              platform={platform}
              brandId={brand.id}
              returnTo="onboarding"
              connections={connections.filter((c) => c.platform === platform)}
              result={result}
              combos={options.find((o) => o.platform === platform)?.combos ?? []}
              initial={options.find((o) => o.platform === platform)?.initial ?? null}
            />
          ))
        )}
        <FormError message={error} />
        <div className="flex gap-3">
          <Button type="button" variant="secondary" onClick={() => navigate({ to: STEP_PATH.brand })} disabled={pending}>
            Back
          </Button>
          <Button type="button" onClick={finish} disabled={pending}>
            {connections.length > 0 ? 'Continue' : 'Skip for now'}
          </Button>
        </div>
      </div>
    </OnboardingCard>
  )
}
