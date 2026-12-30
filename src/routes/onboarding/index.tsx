import { createFileRoute, redirect } from '@tanstack/react-router'
import { PAGE_PATH } from '#/components/onboarding'

export const Route = createFileRoute('/onboarding/')({
  beforeLoad: ({ context: { viewer } }) => {
    throw redirect({ to: PAGE_PATH[viewer.status === 'needs-onboarding' ? viewer.resume : 'welcome'] })
  },
})
