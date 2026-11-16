import { createFileRoute, notFound, useNavigate } from '@tanstack/react-router'
import { z } from 'zod'
import { CarouselEditorPrototype } from '#/prototype/carousel-editor/editor'

// Dev-only clickable prototype for docs/design/carousel-editor.md. Production builds answer 404.
export const Route = createFileRoute('/dev/carousel-editor')({
  validateSearch: z.object({ screen: z.enum(['editor', 'generating', 'failed', 'export']).catch('editor') }),
  beforeLoad: () => {
    if (!import.meta.env.DEV) throw notFound()
  },
  head: () => ({
    meta: [{ title: 'Carousel editor prototype' }, { name: 'robots', content: 'noindex' }],
    links: [
      {
        rel: 'stylesheet',
        href: 'https://fonts.googleapis.com/css2?family=Bebas+Neue&family=Caveat:wght@700&family=Inter:wght@400;700;800&family=Playfair+Display:wght@400;700;800&family=Poppins:wght@400;700;800&display=swap',
      },
    ],
  }),
  component: Prototype,
})

function Prototype() {
  const { screen } = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  return <CarouselEditorPrototype screen={screen} onScreen={(next) => void navigate({ search: { screen: next } })} />
}
