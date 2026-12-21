import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { STEP_PATH } from '#/components/onboarding'
import { WelcomeStory } from '#/components/welcome-story'
import { slideFontLinks } from '#/lib/fonts'
import { guard } from '#/lib/guard'
import { usePostHogIdentity } from '#/lib/posthog'

// Outside the /onboarding layout (the trailing underscore), so the story fills the screen like a phone app's welcome.
// It asks for nothing and saves nothing: /onboarding sends a user here until About you is saved, and Skip goes there.
export const Route = createFileRoute('/onboarding_/welcome')({
  beforeLoad: guard('onboarding'),
  // The scenes draw slides, so the page links the fonts slides use.
  head: () => ({ meta: [{ title: 'Welcome' }], links: slideFontLinks }),
  component: Welcome,
})

function Welcome() {
  const { viewer } = Route.useRouteContext()
  usePostHogIdentity(viewer.status === 'needs-onboarding' ? viewer.userId : undefined)
  const navigate = useNavigate()
  return <WelcomeStory onDone={() => navigate({ to: STEP_PATH.you })} />
}
