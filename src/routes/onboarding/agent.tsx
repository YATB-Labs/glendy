// The last onboarding step: it goes on once the creator's agent has called verify_connection.
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { ConnectAgent, useConnections, verified } from '#/components/agent-handoff'
import { GlendyMark } from '#/components/glendy-mark'
import { OnboardingCard, STEP_PATH, stepGuard } from '#/components/onboarding'
import { Button } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import { posthog } from '#/lib/posthog'
import { siteConfig } from '#/lib/site'
import { fetchConnectedAgents } from '#/server/mcp/functions'

export const Route = createFileRoute('/onboarding/agent')({
  beforeLoad: ({ context }) => stepGuard('agent', context.viewer),
  loader: () => fetchConnectedAgents(),
  gcTime: 0,
  component: ConnectYourAgent,
})

function ConnectYourAgent() {
  const { t, rich } = useI18n()
  const navigate = useNavigate()
  const initial = Route.useLoaderData()
  const { found, failed } = useConnections((now) => verified(now).length === 0, initial)
  const connections = found ?? initial
  const connected = verified(connections).length > 0

  return (
    <OnboardingCard step="agent" title={t('onboarding.agentTitle')}>
      <div className="space-y-5">
        {connected ? (
          <div role="status" className="flex items-center gap-3">
            <GlendyMark size={44} mood="happy" />
            <p className="text-lg font-semibold tracking-tight">{t('mcp.connectDone')}</p>
          </div>
        ) : (
          <ConnectAgent connections={connections} failed={failed} onCopy={() => posthog.capture('onboarding_prompt_copied', { prompt: 'connect' })} />
        )}
        <div className="flex gap-3">
          <Button type="button" variant="secondary" onClick={() => navigate({ to: STEP_PATH.connect })}>
            {t('common.back')}
          </Button>
          <Button type="button" onClick={() => navigate({ to: '/onboarding/start' })} disabled={!connected}>
            {t('common.continue')}
          </Button>
        </div>
        {!connected && siteConfig.support && (
          <p className="text-center text-xs text-zinc-500">
            {rich('onboarding.agentHelp', {
              email: siteConfig.support.email,
              link: (words) => (
                <a href={`mailto:${siteConfig.support?.email}`} className="font-medium text-brand-700 hover:underline">
                  {words}
                </a>
              ),
            })}
          </p>
        )}
      </div>
    </OnboardingCard>
  )
}
