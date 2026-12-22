import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useState } from 'react'
import { ConnectCard, parseConnectReturn } from '#/components/connect-card'
import { OnboardingCard, STEP_PATH, stepGuard } from '#/components/onboarding'
import { Button, FormError } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import { completeOnboarding, getConnectStep } from '#/server/onboarding'

export const Route = createFileRoute('/onboarding/connect')({
  validateSearch: parseConnectReturn,
  beforeLoad: ({ context }) => stepGuard('connect', context.viewer),
  loader: () => getConnectStep(),
  gcTime: 0,
  component: ConnectAccounts,
})

function ConnectAccounts() {
  const { t } = useI18n()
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
      await navigate({ to: '/mcp' })
    } catch {
      setError(t('onboarding.saveFailed'))
      setPending(false)
    }
  }

  return (
    <OnboardingCard step="connect" title={t('onboarding.connectTitle', { brand: brand.name })}>
      <div className="space-y-5">
        {platforms.length === 0 ? (
          <p className="rounded-2xl border-2 border-dashed border-zinc-200 p-4 text-sm text-zinc-600">
            {t('onboarding.connectSoon')}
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
            {t('common.back')}
          </Button>
          <Button type="button" onClick={finish} disabled={pending}>
            {t(connections.length > 0 ? 'common.continue' : 'onboarding.connectSkip')}
          </Button>
        </div>
      </div>
    </OnboardingCard>
  )
}
