import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { WelcomeStory } from '#/components/welcome-story'
import { slideFontLinks } from '#/lib/fonts'
import { guard } from '#/lib/guard'
import { DEMO_SHOWCASE } from '#/lib/landing-demo'
import { getShowcase } from '#/server/showcase/functions'

// Outside the /onboarding layout (the trailing underscore), so the story fills the screen.
// It asks for nothing: /onboarding sends a user here, to the screen they last saw, until they finish it.
export const Route = createFileRoute('/onboarding_/welcome')({
  beforeLoad: guard('onboarding'),
  // The scenes show the showcase's real videos and carousel, as the landing page's demos do; without them, the bundled snapshot of them.
  loader: async () => {
    const showcase = await getShowcase().catch(() => null)
    return { showcase: showcase?.posts ?? [], carousel: showcase?.carousel ?? DEMO_SHOWCASE }
  },
  // The scenes draw slides, so the page links the fonts slides use.
  head: ({ match: { context: { i18n: { t } } } }) => ({ meta: [{ title: t('welcome.pageTitle') }], links: slideFontLinks }),
  component: Welcome,
})

function Welcome() {
  const navigate = useNavigate()
  const { showcase, carousel } = Route.useLoaderData()
  const { viewer } = Route.useRouteContext()
  const from = viewer.status === 'needs-onboarding' ? viewer.welcomeScreen : null
  return <WelcomeStory showcase={showcase} carousel={carousel} from={from} onDone={() => navigate({ to: '/onboarding' })} />
}
