import { Link, createFileRoute, notFound } from '@tanstack/react-router'
import { CAROUSEL_ERROR_COPY, useRefreshWhile } from '#/components/carousel'
import { GlendyMark } from '#/components/ui'
import { ASPECT_RATIO } from '#/lib/carousel-doc'
import { fetchCarousel } from '#/server/carousel/functions'

// A stand-in for the editor (docs/design/carousel-editor.md, "The editor"): the draft's title and each slide's photo.
export const Route = createFileRoute('/_app/carousels/$conversionId_/$carouselId')({
  loader: async ({ params }) => {
    const result = await fetchCarousel({ data: { carouselId: params.carouselId } })
    if (!result.ok || result.carousel.conversionId !== params.conversionId) throw notFound()
    return result
  },
  gcTime: 0,
  head: () => ({ meta: [{ title: 'Carousel' }] }),
  component: CarouselPage,
})

function CarouselPage() {
  const { carousel, doc } = Route.useLoaderData()
  useRefreshWhile(carousel.status === 'generating', 2000)
  return (
    <main className="mx-auto max-w-5xl px-4 pt-8 pb-20">
      <Link to="/carousels/$conversionId" params={{ conversionId: carousel.conversionId }} search={{ source: true }} className="text-sm font-medium text-brand-700 hover:underline">
        ← Source
      </Link>
      {doc ? (
        <>
          <h1 className="mt-6 text-xl font-semibold tracking-tight">{doc.title || 'Untitled carousel'}</h1>
          <p className="mt-0.5 text-sm text-zinc-600">
            {doc.slides.length} {doc.slides.length === 1 ? 'slide' : 'slides'}
          </p>
          <ol aria-label="Slides" className="mt-6 flex flex-wrap gap-4">
            {doc.slides.map((slide, i) => (
              <li key={slide.id} className="w-48">
                <img
                  src={`/api/conversions/${carousel.conversionId}/photos/${slide.photo.photoId}`}
                  alt={`Slide ${i + 1}`}
                  style={{ aspectRatio: ASPECT_RATIO[doc.aspect] }}
                  className="w-full rounded-2xl bg-zinc-900 object-cover"
                />
                <p className="mt-1.5 line-clamp-2 text-xs text-zinc-600">{slide.layers.flatMap((l) => (l.type === 'text' ? [l.text] : [])).join(' · ')}</p>
              </li>
            ))}
          </ol>
        </>
      ) : (
        <div className="mt-6 flex items-center gap-4">
          <GlendyMark size={48} className={carousel.status === 'generating' ? 'motion-safe:animate-bob' : undefined} />
          <p role={carousel.status === 'failed' ? 'alert' : 'status'} className="text-sm text-zinc-700">
            {carousel.status === 'generating' ? "Glendy's writing your slides." : CAROUSEL_ERROR_COPY[carousel.errorCode ?? 'unknown']}
          </p>
        </div>
      )}
    </main>
  )
}
