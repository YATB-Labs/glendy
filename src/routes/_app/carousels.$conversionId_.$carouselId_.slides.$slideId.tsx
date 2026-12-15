import { createFileRoute, redirect } from '@tanstack/react-router'
import { z } from 'zod'

// Legacy per-slide takes room is disabled in favor of the Freeform Carousel Board; redirect straight back to the board.
export const Route = createFileRoute('/_app/carousels/$conversionId_/$carouselId_/slides/$slideId')({
  validateSearch: z.object({ view: z.enum(['rounds', 'tree']).optional().catch(undefined), take: z.string().optional().catch(undefined) }),
  beforeLoad: ({ params: { conversionId, carouselId } }) => {
    throw redirect({ to: '/carousels/$conversionId/$carouselId', params: { conversionId, carouselId } })
  },
})
