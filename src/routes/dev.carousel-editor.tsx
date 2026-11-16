import { createFileRoute, notFound, useNavigate } from '@tanstack/react-router'
import { z } from 'zod'
import { CarouselEditorPrototype } from '#/prototype/carousel-editor/editor'
import { standInDraft, type Source } from '#/prototype/carousel-editor/fixture'
import { fetchConversion } from '#/server/carousel/functions'

// Dev-only clickable prototype for docs/design/carousel-editor.md. Production builds answer 404.
export const Route = createFileRoute('/dev/carousel-editor')({
  validateSearch: z.object({ screen: z.enum(['editor', 'generating', 'failed', 'export']).catch('editor'), conversion: z.string().optional() }),
  beforeLoad: () => {
    if (!import.meta.env.DEV) throw notFound()
  },
  // ?conversion=<id> opens a real, ready conversion of the signed-in user instead of the fixture.
  loaderDeps: ({ search }) => ({ conversion: search.conversion }),
  loader: async ({ deps }) => {
    if (!deps.conversion) return null
    const result = await fetchConversion({ data: { conversionId: deps.conversion } })
    const video = result.ok ? result.assets.find((a) => a.role === 'video') : undefined
    if (!result.ok || result.conversion.status !== 'ready' || !video?.durationMs) throw notFound()
    const source: Source = {
      videoUrl: `/api/conversions/${result.conversion.id}/assets/${video.id}`,
      // shortcut: assumes a vertical video, which every Reel and TikTok is; read videoWidth once landscape posts convert.
      videoAspect: 9 / 16,
      durationMs: video.durationMs,
      transcript: result.transcript?.segments ?? [],
    }
    const title = result.conversion.post.caption?.split('\n')[0].slice(0, 60) || 'Untitled carousel'
    return { id: result.conversion.id, source, draft: standInDraft(title, source), handle: result.conversion.post.accountName }
  },
  gcTime: 0,
  head: () => ({
    meta: [{ title: 'Carousel editor prototype' }, { name: 'robots', content: 'noindex' }],
    links: [
      {
        rel: 'stylesheet',
        href: 'https://fonts.googleapis.com/css2?family=TikTok+Sans:wght@400;700;800&display=swap',
      },
    ],
  }),
  component: Prototype,
})

function Prototype() {
  const { screen, conversion } = Route.useSearch()
  const real = Route.useLoaderData()
  const navigate = useNavigate({ from: Route.fullPath })
  return (
    <CarouselEditorPrototype
      key={real?.id ?? 'fixture'}
      screen={screen}
      onScreen={(next) => void navigate({ search: { screen: next, conversion } })}
      {...(real && { source: real.source, draft: real.draft, label: `Real video from @${real.handle}. The draft is a stand-in for the model. Nothing saves.` })}
    />
  )
}
