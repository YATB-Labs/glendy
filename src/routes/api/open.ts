import { createFileRoute } from '@tanstack/react-router'
import { getOpenMetrics } from '#/server/open-metrics'

// src/server/shared-page.ts sets how long it is cached.
export const Route = createFileRoute('/api/open')({
  server: {
    handlers: {
      GET: async () => {
        const result = await getOpenMetrics()
        if (!result.ok) return Response.json({ error: result.error }, { status: 404 })
        return Response.json(result.metrics)
      },
    },
  },
})
