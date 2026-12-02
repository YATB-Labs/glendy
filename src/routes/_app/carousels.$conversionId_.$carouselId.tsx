import { createFileRoute, notFound } from '@tanstack/react-router'
import { titleLine, useRefreshWhile } from '#/components/carousel'
import { CarouselEditor } from '#/components/carousel-editor/editor'
import { isFinal } from '#/lib/carousel'
import { slideFontLinks } from '#/lib/fonts'
import { fetchCarouselEditor } from '#/server/carousel/functions'

// The carousel editor (docs/design/carousel-editor.md, "The editor"), and its shell while the draft is written.
export const Route = createFileRoute('/_app/carousels/$conversionId_/$carouselId')({
  loader: async ({ params }) => {
    const result = await fetchCarouselEditor({ data: params })
    if (!result.ok) throw notFound()
    const { post, ...editor } = result
    return { ...editor, post, videoLine: titleLine(post) }
  },
  gcTime: 0,
  head: ({ loaderData }) => ({ meta: [{ title: loaderData?.carousel.title || 'Carousel' }], links: slideFontLinks }),
  component: CarouselPage,
})

function CarouselPage() {
  const { carousel, doc, source, post, videoLine, conversation, conversion } = Route.useLoaderData()
  // While the video is prepped; the draft's progress and conversation are read more often on their own (Pending).
  useRefreshWhile(carousel.status === 'generating' && !isFinal(conversion.status), 2000)
  return (
    <CarouselEditor
      // A fresh editor per carousel and per status, so a draft that just finished opens on its own document.
      key={`${carousel.id}-${carousel.status}`}
      carousel={carousel}
      doc={doc}
      conversation={conversation}
      source={source}
      post={post}
      conversion={conversion}
      videoLine={videoLine}
    />
  )
}
