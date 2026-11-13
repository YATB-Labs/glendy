import { createFileRoute, redirect } from '@tanstack/react-router'
import { STEP_PATH } from '#/components/onboarding'

export const Route = createFileRoute('/onboarding/')({
  beforeLoad: ({ context: { viewer } }) => {
    throw redirect({ to: STEP_PATH[viewer.status === 'needs-onboarding' ? viewer.step : 'you'] })
  },
})
