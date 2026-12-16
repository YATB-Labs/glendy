import { createFileRoute, notFound } from '@tanstack/react-router'
import { useEffect } from 'react'
import { z } from 'zod'
import { CarouselSlide } from '#/components/carousel-slide'
import type { Slide } from '#/lib/carousel-doc'
import { slideFontLinks } from '#/lib/fonts'
import { fetchRenderFrame, fetchRenderSheet, fetchRenderSlide, fetchRenderTake } from '#/server/carousel/functions'

// The render route (docs/design/carousel-editor.md, "One renderer"): one slide at the export size and nothing else,
// for Browser Run to screenshot, or with `sheet=1` every written slide of a draft tiled small in one picture. It has
// no session; the token in the URL stands in for one. With `take` it draws one attempt of a slide take.
export const Route = createFileRoute('/render/carousels/$carouselId')({
  // Numbers stay numbers, so the router writes the URL back exactly as the Workflow built it.
  validateSearch: z.object({
    // An export names its revision, a draft being written its attempt; the other stays out of the URL.
    revision: z.coerce.number().int().optional().catch(undefined),
    attempt: z.coerce.number().int().optional().catch(undefined),
    slide: z.coerce.number().int().optional().catch(undefined),
    sheet: z.coerce.number().int().optional().catch(undefined),
    take: z.string().optional().catch(undefined),
    frame: z.string().optional().catch(undefined),
    token: z.string().catch(''),
  }),
  loaderDeps: ({ search }) => search,
  loader: async ({ params: { carouselId }, deps: { sheet, slide = 0, take, frame, ...deps } }) => {
    const result = frame
      ? await fetchRenderFrame({ data: { carouselId, frame, token: deps.token } })
      : take
        ? await fetchRenderTake({ data: { carouselId, take, attempt: deps.attempt ?? 0, token: deps.token } })
        : sheet === 1
          ? await fetchRenderSheet({ data: { carouselId, attempt: deps.attempt ?? 0, token: deps.token } })
          : await fetchRenderSlide({ data: { carouselId, slide, ...deps } })
    if (!result.ok) throw notFound()
    return result
  },
  gcTime: 0,
  head: () => ({ meta: [{ name: 'robots', content: 'noindex' }], links: slideFontLinks }),
  component: Render,
})

type Ok<T extends (...args: never[]) => Promise<unknown>> = Extract<Awaited<ReturnType<T>>, { ok: true }>

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve))

/**
 * Tells Browser Run the slides are drawn: their photos are in place, every text layer's font has loaded, and so have
 * the fonts and images of their html layers, which start loading once a frame has laid them out.
 */
async function markReady(slides: Slide[]) {
  await Promise.all(slides.flatMap((s) => s.layers.map((l) => (l.type === 'text' ? document.fonts.load(`${l.weight} 16px "${l.font}"`, l.text) : null))))
  await nextFrame()
  await nextFrame()
  await Promise.all([document.fonts.ready, ...[...document.images].map((img) => img.decode().catch(() => {}))])
  document.body.dataset.ready = '1'
}

function Render() {
  const data = Route.useLoaderData()
  return 'slides' in data ? <RenderSheet {...data} /> : <RenderSlide {...data} />
}

function RenderSlide({ slide, aspect, width, photos }: Ok<typeof fetchRenderSlide>) {
  // markReady waits for the fonts and for every photo to decode.
  useEffect(() => void markReady([slide]), [slide])
  return <CarouselSlide slide={slide} aspect={aspect} width={width} photoSrc={(id) => photos[id] ?? ''} />
}

/** A draft's written slides in rows of `columns`, each under its index as Glendy numbers them. */
function RenderSheet({ slides, photos, aspect, columns, gap, label, tile, width, height }: Ok<typeof fetchRenderSheet>) {
  useEffect(() => void markReady(slides.map((s) => s.slide)), [slides])
  return (
    <div className="grid content-start bg-zinc-200" style={{ width, height, padding: gap, gap, gridTemplateColumns: `repeat(${columns}, ${tile.width}px)` }}>
      {slides.map(({ index, slide }) => (
        <figure key={slide.id}>
          <figcaption className="text-2xl font-bold text-zinc-900 tabular-nums" style={{ height: label }}>
            {index}
          </figcaption>
          <CarouselSlide slide={slide} aspect={aspect} width={tile.width} photoSrc={(id) => photos[id] ?? ''} />
        </figure>
      ))}
    </div>
  )
}
