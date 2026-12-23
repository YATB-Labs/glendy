import { createFileRoute, notFound } from '@tanstack/react-router'
import { titleLine, useRefreshWhile } from '#/components/carousel'
import { CarouselEditor } from '#/components/carousel-editor/editor'
import { BrandKitContext } from '#/components/carousel-editor/shared'
import { useI18n } from '#/i18n/react'
import { isFinal } from '#/lib/carousel'
import { slideFontLinks } from '#/lib/fonts'
import { fetchCarouselChat, fetchCarouselEditor } from '#/server/carousel/functions'

// The carousel editor (docs/design/carousel-editor.md, "The editor"), and its shell while the draft is written.
export const Route = createFileRoute('/_app/carousels/$conversionId_/$carouselId')({
  loader: async ({ params }) => {
    const [result, chat] = await Promise.all([fetchCarouselEditor({ data: params }), fetchCarouselChat({ data: { carouselId: params.carouselId } })])
    if (!result.ok) throw notFound()
    return { ...result, chat: chat.ok ? chat.chat : null }
  },
  gcTime: 0,
  head: ({ loaderData, match: { context: { i18n: { t } } } }) => ({ meta: [{ title: loaderData?.carousel.title || t('editor.carousel') }], links: slideFontLinks }),
  component: CarouselPage,
})

function CarouselPage() {
  const { t } = useI18n()
  const { carousel, doc, brandKit, source, post, messages, chat, conversion, photos } = Route.useLoaderData()
  // An agent's board opens before its video is ready. Pending refreshes itself.
  useRefreshWhile(carousel.status === 'draft' && !isFinal(conversion.status), 3000)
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
        videoLine={titleLine(post, t)}
        photos={photos}
      />
    </BrandKitContext>
  )
}
