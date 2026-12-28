import { createFileRoute, notFound } from '@tanstack/react-router'
import { useRefreshWhile } from '#/components/carousel'
import { CarouselEditor } from '#/components/carousel-editor/editor'
import { BrandKitContext } from '#/components/carousel-editor/shared'
import { isFinal } from '#/lib/carousel'
import { slideFontLinks } from '#/lib/fonts'
import { fetchCarouselEditor } from '#/server/carousel/functions'

// The carousel editor (docs/design/carousel-editor.md, "The editor").
export const Route = createFileRoute('/_app/carousels/$conversionId_/$carouselId')({
  loader: async ({ params }) => {
    const result = await fetchCarouselEditor({ data: params })
    if (!result.ok) throw notFound()
    return result
  },
  gcTime: 0,
  head: ({ loaderData, match: { context: { i18n: { t } } } }) => ({ meta: [{ title: loaderData?.carousel.title || t('editor.carousel') }], links: slideFontLinks }),
  component: CarouselPage,
})

function CarouselPage() {
  const { carousel, doc, brandKit, source, conversion, photos } = Route.useLoaderData()
  // An agent's board opens before its video is ready.
  useRefreshWhile(!isFinal(conversion.status), 3000)
  return (
    <BrandKitContext value={brandKit}>
      <CarouselEditor
        key={carousel.id}
        carousel={carousel}
        doc={doc}
        source={source}
        photos={photos}
      />
    </BrandKitContext>
  )
}
