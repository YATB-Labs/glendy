import { createFileRoute } from '@tanstack/react-router'
import { receiveApiRequest } from '#/server/api/http'

// The public REST API. Its routes are in src/server/api/routes.ts.
export const Route = createFileRoute('/api/v1/$')({
  server: { handlers: { ANY: ({ request }) => receiveApiRequest(request) } },
})
