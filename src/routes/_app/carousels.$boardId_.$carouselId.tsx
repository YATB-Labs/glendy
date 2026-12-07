import { createFileRoute, notFound } from '@tanstack/react-router'
import { titleLine } from '#/components/carousel'
import { CarouselEditor } from '#/components/carousel-editor/editor'
import { slideFontLinks } from '#/lib/fonts'
import { fetchCarouselEditor } from '#/server/carousel/functions'

// The carousel editor (docs/design/carousel-editor.md, "The editor"), and its shell while the draft is written.
export const Route = createFileRoute('/_app/carousels/$boardId_/$carouselId')({
  loader: async ({ params }) => {
    const result = await fetchCarouselEditor({ data: params })
    if (!result.ok) throw notFound()
    return { ...result, videoLine: result.post ? titleLine(result.post) : '' }
  },
  gcTime: 0,
  head: ({ loaderData }) => ({ meta: [{ title: loaderData?.carousel.title || 'Carousel' }], links: slideFontLinks }),
  component: CarouselPage,
})

function CarouselPage() {
  const { carousel, doc, source, post, videoLine, messages, task, prep, photos } = Route.useLoaderData()
  return (
    <CarouselEditor
      // A fresh editor per carousel and per status, so a draft that just finished opens on its own document.
      key={`${carousel.id}-${carousel.status}`}
      carousel={carousel}
      doc={doc}
      messages={messages}
      task={task}
      source={source}
      post={post}
      prep={prep}
      videoLine={videoLine}
      photos={photos}
    />
  )
}
