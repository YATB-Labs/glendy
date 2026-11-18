import { createFileRoute, notFound } from '@tanstack/react-router'
import { titleLine, useRefreshWhile } from '#/components/carousel'
import { CarouselEditor } from '#/components/carousel-editor/editor'
import { fetchCarousel, fetchCarousels, fetchConversion } from '#/server/carousel/functions'

// The carousel editor (docs/design/carousel-editor.md, "The editor"), and its shell while the draft is written.
export const Route = createFileRoute('/_app/carousels/$conversionId_/$carouselId')({
  loader: async ({ params: { conversionId, carouselId } }) => {
    const [result, conversion, list] = await Promise.all([
      fetchCarousel({ data: { carouselId } }),
      fetchConversion({ data: { conversionId } }),
      fetchCarousels({ data: { conversionId, limit: 100 } }),
    ])
    if (!result.ok || result.carousel.conversionId !== conversionId || !conversion.ok) throw notFound()
    const video = conversion.assets.find((a) => a.role === 'video' && a.ordinal === 0)
    const photoTimes = result.doc?.slides.map((s) => s.photo.timeMs ?? 0) ?? []
    return {
      ...result,
      carousels: list.ok ? list.carousels : [],
      videoLine: titleLine(conversion.conversion.post),
      source: {
        conversionId,
        videoUrl: video ? `/api/conversions/${conversionId}/assets/${video.id}` : null,
        durationMs: video?.durationMs ?? conversion.conversion.post.durationMs ?? Math.max(1000, ...photoTimes.map((t) => t + 1000)),
        transcript: (conversion.transcript?.segments ?? []).map(({ startMs, endMs, text }) => ({ startMs, endMs, text })),
        sheets: conversion.sheets,
      },
    }
  },
  gcTime: 0,
  head: ({ loaderData }) => ({ meta: [{ title: loaderData?.carousel.title || 'Carousel' }] }),
  component: CarouselPage,
})

function CarouselPage() {
  const { carousel, doc, carousels, source, videoLine } = Route.useLoaderData()
  useRefreshWhile(carousel.status === 'generating', 2000)
  return (
    <CarouselEditor
      // A fresh editor per carousel and per status, so a draft that just finished opens on its own document.
      key={`${carousel.id}-${carousel.status}`}
      carousel={carousel}
      doc={doc}
      carousels={carousels}
      source={source}
      videoLine={videoLine}
      onExport={() => {}}
    />
  )
}
