import { createFileRoute, redirect } from '@tanstack/react-router'
import { z } from 'zod'
import { FocusRoom } from '#/components/carousel-editor/takes/focus-room'
import { slideFontLinks } from '#/lib/fonts'
import { fetchSlideTakes } from '#/server/carousel/functions'

// A slide's focus room (docs/design/slide-takes.md): ask Glendy for takes on one slide, see them as rounds or a tree,
// and put one in the carousel.
export const Route = createFileRoute('/_app/carousels/$conversionId_/$carouselId_/slides/$slideId')({
  validateSearch: z.object({ view: z.enum(['rounds', 'tree']).optional().catch(undefined), take: z.string().optional().catch(undefined) }),
  loader: async ({ params: { conversionId, carouselId, slideId } }) => {
    const room = await fetchSlideTakes({ data: { carouselId, slideId } })
    if (!room.ok) throw redirect({ to: '/carousels/$conversionId/$carouselId', params: { conversionId, carouselId } })
    return room
  },
  gcTime: 0,
  head: () => ({ meta: [{ title: 'Edit slide' }], links: slideFontLinks }),
  component: FocusRoomPage,
})

function FocusRoomPage() {
  const room = Route.useLoaderData()
  const { view, take } = Route.useSearch()
  // A fresh room per slide, so a selection never carries over to another slide's takes, and per take a chat card opens.
  return <FocusRoom key={`${room.slideId}.${take ?? ''}`} room={room} view={view ?? 'rounds'} take={take} />
}
