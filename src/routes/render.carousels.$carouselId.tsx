import { createFileRoute, notFound } from '@tanstack/react-router'
import { useCallback } from 'react'
import { z } from 'zod'
import { CarouselSlide } from '#/components/carousel-slide'
import type { Slide } from '#/lib/carousel-doc'
import { fetchRenderSlide } from '#/server/carousel/functions'

// The render route (docs/design/carousel-editor.md, "One renderer"): one slide at the export size and nothing else,
// for Browser Run to screenshot. It has no session; the token in the URL stands in for one.
export const Route = createFileRoute('/render/carousels/$carouselId')({
  // Numbers stay numbers, so the router writes the URL back exactly as the Workflow built it.
  validateSearch: z.object({
    revision: z.coerce.number().int().catch(0),
    slide: z.coerce.number().int().catch(0),
    token: z.string().catch(''),
  }),
  loaderDeps: ({ search }) => search,
  loader: async ({ params: { carouselId }, deps }) => {
    const result = await fetchRenderSlide({ data: { carouselId, ...deps } })
    if (!result.ok) throw notFound()
    return result
  },
  gcTime: 0,
  head: () => ({ meta: [{ name: 'robots', content: 'noindex' }] }),
  component: RenderSlide,
})

/** Tells Browser Run the slide is drawn: its photo is in place and every text layer's font has loaded. */
async function markReady(slide: Slide) {
  await Promise.all(slide.layers.map((l) => (l.type === 'text' ? document.fonts.load(`${l.weight} 16px "${l.font}"`, l.text) : null)))
  await document.fonts.ready
  document.body.dataset.ready = '1'
}

function RenderSlide() {
  const { slide, aspect, width, photoUrl } = Route.useLoaderData()
  const onPhotoLoad = useCallback(() => void markReady(slide), [slide])
  return <CarouselSlide slide={slide} aspect={aspect} width={width} photoUrl={photoUrl} onPhotoLoad={onPhotoLoad} />
}
