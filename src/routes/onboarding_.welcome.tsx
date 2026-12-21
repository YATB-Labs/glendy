import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { STEP_PATH } from '#/components/onboarding'
import { WelcomeStory } from '#/components/welcome-story'
import { slideFontLinks } from '#/lib/fonts'
import { guard } from '#/lib/guard'
import { DEMO_SHOWCASE } from '#/lib/landing-demo'
import { usePostHogIdentity } from '#/lib/posthog'
import { getShowcase } from '#/server/showcase/functions'

// Outside the /onboarding layout (the trailing underscore), so the story fills the screen like a phone app's welcome.
// It asks for nothing and saves nothing: /onboarding sends a user here until About you is saved, and Skip goes there.
export const Route = createFileRoute('/onboarding_/welcome')({
  beforeLoad: guard('onboarding'),
  // The scenes show the showcase's real videos and carousel, as the landing page's demos do; without them, made-up ones.
  loader: async () => {
    const showcase = await getShowcase().catch(() => null)
    return { showcase: showcase?.posts ?? [], carousel: showcase?.carousel ?? DEMO_SHOWCASE }
  },
  // The scenes draw slides, so the page links the fonts slides use.
  head: () => ({ meta: [{ title: 'Welcome' }], links: slideFontLinks }),
  component: Welcome,
})

function Welcome() {
  const { viewer } = Route.useRouteContext()
  usePostHogIdentity(viewer.status === 'needs-onboarding' ? viewer.userId : undefined)
  const navigate = useNavigate()
  const { showcase, carousel } = Route.useLoaderData()
  return <WelcomeStory showcase={showcase} carousel={carousel} onDone={() => navigate({ to: STEP_PATH.you })} />
}
