// After the last onboarding step: the prompt that has the creator's agent show them around. Continue opens the app.
import { createFileRoute, redirect, useNavigate } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useState } from 'react'
import { PromptToPaste, verified } from '#/components/agent-handoff'
import { OnboardingCard, STEP_PATH, stepGuard } from '#/components/onboarding'
import { Button, FormError } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import { ONBOARDING_PROMPT } from '#/lib/agent-guide'
import { posthog } from '#/lib/posthog'
import { fetchConnectedAgents } from '#/server/mcp/functions'
import { completeOnboarding } from '#/server/onboarding'
import type { FinishOnboardingError } from '#/server/profile'

const FINISH_STEP = {
  no_profile: STEP_PATH.you,
  no_brand: STEP_PATH.brand,
  no_agent: STEP_PATH.agent,
} as const satisfies Record<FinishOnboardingError, string>

export const Route = createFileRoute('/onboarding/start')({
  beforeLoad: ({ context }) => stepGuard('agent', context.viewer),
  loader: async () => {
    if (verified(await fetchConnectedAgents()).length === 0) throw redirect({ to: STEP_PATH.agent })
  },
  gcTime: 0,
  component: GetStarted,
})

function GetStarted() {
  const { t } = useI18n()
  const navigate = useNavigate()
  const complete = useServerFn(completeOnboarding)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function finish() {
    setPending(true)
    setError(null)
    try {
      const result = await complete()
      if (!result.ok) {
        await navigate({ to: FINISH_STEP[result.error] })
        return
      }
      await navigate({ to: '/mcp' })
    } catch {
      setError(t('onboarding.saveFailed'))
      setPending(false)
    }
  }

  return (
    <OnboardingCard title={t('mcp.startTitle')}>
      <div className="space-y-5">
        <PromptToPaste prompt={ONBOARDING_PROMPT} label={t('mcp.startPaste')} onCopy={() => posthog.capture('onboarding_prompt_copied', { prompt: 'first_session' })} />
        <FormError message={error} />
        <div className="flex gap-3">
          <Button type="button" variant="secondary" onClick={() => navigate({ to: STEP_PATH.agent })} disabled={pending}>
            {t('common.back')}
          </Button>
          <Button type="button" onClick={finish} disabled={pending}>
            {t('common.continue')}
          </Button>
        </div>
      </div>
    </OnboardingCard>
  )
}
