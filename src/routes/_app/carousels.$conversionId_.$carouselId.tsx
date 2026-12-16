import { createFileRoute, notFound } from '@tanstack/react-router'
import { titleLine } from '#/components/carousel'
import { CarouselEditor } from '#/components/carousel-editor/editor'
import { BrandKitContext } from '#/components/carousel-editor/shared'
import { slideFontLinks } from '#/lib/fonts'
import { fetchCarouselChat, fetchCarouselEditor } from '#/server/carousel/functions'

// The carousel editor (docs/design/carousel-editor.md, "The editor"), and its shell while the draft is written.
export const Route = createFileRoute('/_app/carousels/$conversionId_/$carouselId')({
  loader: async ({ params }) => {
    const [result, chat] = await Promise.all([fetchCarouselEditor({ data: params }), fetchCarouselChat({ data: { carouselId: params.carouselId } })])
    if (!result.ok) throw notFound()
    return { ...result, chat: chat.ok ? chat.chat : null, videoLine: titleLine(result.post) }
  },
  gcTime: 0,
  head: ({ loaderData }) => ({ meta: [{ title: loaderData?.carousel.title || 'Carousel' }], links: slideFontLinks }),
  component: CarouselPage,
})

function CarouselPage() {
  const { carousel, doc, brandKit, source, post, videoLine, messages, chat, conversion, photos } = Route.useLoaderData()
  return (
    <BrandKitContext value={brandKit}>
      <CarouselEditor
        // A fresh editor per carousel and per status, so a draft that just finished opens on its own document.
        key={`${carousel.id}-${carousel.status}`}
        carousel={carousel}
        doc={doc}
        messages={messages}
        chat={chat}
        source={source}
        post={post}
        conversion={conversion}
        videoLine={videoLine}
        photos={photos}
      />
    </BrandKitContext>
  )
}
