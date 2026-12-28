import { createFileRoute, notFound } from '@tanstack/react-router'
import { useEffect } from 'react'
import { z } from 'zod'
import { CarouselSlide } from '#/components/carousel-slide'
import type { Slide } from '#/lib/carousel-doc'
import { slideFontLinks } from '#/lib/fonts'
import { fetchRenderFrame, fetchRenderSlide } from '#/server/carousel/functions'

// The render route (docs/design/carousel-editor.md, "One renderer"): one slide at the export size and nothing else,
// for Browser Run to screenshot. It has no session; the token in the URL stands in for one.
export const Route = createFileRoute('/render/carousels/$carouselId')({
  // Numbers stay numbers, so the router writes the URL back exactly as the Workflow built it.
  validateSearch: z.object({
    // An export names its revision and slide, a live frame its id; the other stays out of the URL.
    revision: z.coerce.number().int().optional().catch(undefined),
    slide: z.coerce.number().int().optional().catch(undefined),
    frame: z.string().optional().catch(undefined),
    token: z.string().catch(''),
  }),
  loaderDeps: ({ search }) => search,
  loader: async ({ params: { carouselId }, deps: { revision = 0, slide = 0, frame, token } }) => {
    const result = frame
      ? await fetchRenderFrame({ data: { carouselId, frame, token } })
      : await fetchRenderSlide({ data: { carouselId, revision, slide, token } })
    if (!result.ok) throw notFound()
    return result
  },
  gcTime: 0,
  head: () => ({ meta: [{ name: 'robots', content: 'noindex' }], links: slideFontLinks }),
  component: Render,
})

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve))

/**
 * Tells Browser Run the slide is drawn: its photos are in place, every text layer's font has loaded, and so have
 * the fonts and images of its html layers, which start loading once a frame has laid them out.
 */
async function markReady(slide: Slide) {
  await Promise.all(slide.layers.map((l) => (l.type === 'text' ? document.fonts.load(`${l.weight} 16px "${l.font}"`, l.text) : null)))
  await nextFrame()
  await nextFrame()
  await Promise.all([document.fonts.ready, ...[...document.images].map((img) => img.decode().catch(() => {}))])
  document.body.dataset.ready = '1'
}

function Render() {
  const { slide, aspect, width, photos } = Route.useLoaderData()
  // markReady waits for the fonts and for every photo to decode.
  useEffect(() => void markReady(slide), [slide])
  return <CarouselSlide slide={slide} aspect={aspect} width={width} photoSrc={(id) => photos[id] ?? ''} />
}
