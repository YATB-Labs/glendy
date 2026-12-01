import { createFileRoute, notFound } from '@tanstack/react-router'
import { useEffect } from 'react'
import { z } from 'zod'
import { CarouselSlide } from '#/components/carousel-slide'
import type { Slide } from '#/lib/carousel-doc'
import { slideFontLinks } from '#/lib/fonts'
import { fetchRenderSlide } from '#/server/carousel/functions'

// The render route (docs/design/carousel-editor.md, "One renderer"): one slide at the export size and nothing else,
// for Browser Run to screenshot. It has no session; the token in the URL stands in for one.
export const Route = createFileRoute('/render/carousels/$carouselId')({
  // Numbers stay numbers, so the router writes the URL back exactly as the Workflow built it.
  validateSearch: z.object({
    // An export names its revision, a draft being written its attempt; the other stays out of the URL.
    revision: z.coerce.number().int().optional().catch(undefined),
    attempt: z.coerce.number().int().optional().catch(undefined),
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
  head: () => ({ meta: [{ name: 'robots', content: 'noindex' }], links: slideFontLinks }),
  component: RenderSlide,
})

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve))

/**
 * Tells Browser Run the slide is drawn: its photo is in place, every text layer's font has loaded, and so have the
 * fonts and images of its html layers, which start loading once a frame has laid them out.
 */
async function markReady(slide: Slide) {
  await Promise.all(slide.layers.map((l) => (l.type === 'text' ? document.fonts.load(`${l.weight} 16px "${l.font}"`, l.text) : null)))
  await nextFrame()
  await nextFrame()
  await Promise.all([document.fonts.ready, ...[...document.images].map((img) => img.decode().catch(() => {}))])
  document.body.dataset.ready = '1'
}

function RenderSlide() {
  const { slide, aspect, width, photos } = Route.useLoaderData()
  // A slide with no photo has nothing to wait for but its layers.
  useEffect(() => {
    if (!slide.photo) void markReady(slide)
  }, [slide])
  return <CarouselSlide slide={slide} aspect={aspect} width={width} photoSrc={(id) => photos[id] ?? ''} onPhotoLoad={() => void markReady(slide)} />
}
