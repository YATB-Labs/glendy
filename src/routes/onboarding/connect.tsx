import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useState } from 'react'
import { ConnectCard, parseConnectReturn } from '#/components/connect-card'
import { OnboardingCard, STEP_PATH, stepGuard } from '#/components/onboarding'
import { Button, FormError } from '#/components/ui'
import { WhyConnect } from '#/components/why-connect'
import { useI18n } from '#/i18n/react'
import type { PlainKey } from '#/i18n/translate'
import { getConnectStep, leaveConnectStep } from '#/server/onboarding'
import type { Platform } from '#/server/social/types'

const HINT = {
  tiktok: 'onboarding.connectHintTiktok',
  instagram: 'onboarding.connectHintInstagram',
  facebook: 'onboarding.connectHintFacebook',
} as const satisfies Partial<Record<Platform, PlainKey>>

export const Route = createFileRoute('/onboarding/connect')({
  validateSearch: parseConnectReturn,
  beforeLoad: ({ context }) => stepGuard('connect', context.viewer),
  loader: () => getConnectStep(),
  gcTime: 0,
  component: ConnectAccounts,
})

function ConnectAccounts() {
  const { t } = useI18n()
  const { brand, options, connections, tiktokPrivateOnly } = Route.useLoaderData()
  const result = Route.useSearch()
  const navigate = useNavigate()
  const leave = useServerFn(leaveConnectStep)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function onContinue() {
    setPending(true)
    setError(null)
    try {
      const result = await leave()
      await navigate({ to: result.ok ? STEP_PATH.agent : STEP_PATH.brand })
    } catch {
      setError(t('onboarding.saveFailed'))
      setPending(false)
    }
  }

  return (
    <OnboardingCard step="connect" title={t('onboarding.connectTitle', { brand: brand.name })} subtitle={t('onboarding.connectOptional')}>
      <div className="space-y-5">
        {options.length === 0 ? (
          <p className="rounded-2xl border-2 border-dashed border-zinc-200 p-4 text-sm text-zinc-600">
            {t('onboarding.connectSoon')}
          </p>
        ) : (
          <>
            {options.map(({ platform, combos, initial }) => (
              <div key={platform}>
                <ConnectCard
                  platform={platform}
                  brandId={brand.id}
                  returnTo="onboarding"
                  connections={connections.filter((c) => c.platform === platform)}
                  result={result}
                  combos={combos}
                  initial={initial}
                />
                {platform !== 'youtube' && (platform !== 'tiktok' || tiktokPrivateOnly) && <p className="mt-2 px-4 text-xs text-zinc-600">{t(HINT[platform])}</p>}
              </div>
            ))}
            <WhyConnect replies={options.some((o) => o.combos.some((c) => c.includes('replies')))} connected={connections.length > 0} />
          </>
        )}
        <FormError message={error} />
        <div className="flex gap-3">
          <Button type="button" variant="secondary" className="flex-1" onClick={() => navigate({ to: STEP_PATH.brand })} disabled={pending}>
            {t('common.back')}
          </Button>
          <Button type="button" variant={connections.length > 0 ? 'primary' : 'secondary'} className="flex-1" onClick={onContinue} disabled={pending}>
            {t(connections.length > 0 ? 'common.continue' : 'onboarding.connectSkip')}
          </Button>
        </div>
      </div>
    </OnboardingCard>
  )
}
