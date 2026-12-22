import { createFileRoute, redirect } from '@tanstack/react-router'
import { STEP_PATH, WELCOME_PATH } from '#/components/onboarding'
import { onboardingEntry } from '#/lib/access'

export const Route = createFileRoute('/onboarding/')({
  beforeLoad: ({ context: { viewer } }) => {
    const entry = onboardingEntry(viewer.status === 'needs-onboarding' ? viewer.step : 'you')
    throw redirect({ to: entry === 'welcome' ? WELCOME_PATH : STEP_PATH[entry] })
  },
})
