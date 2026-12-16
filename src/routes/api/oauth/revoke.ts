import { createFileRoute } from '@tanstack/react-router'
import { corsPreflight, receiveOAuthRevoke } from '#/server/mcp/http'

export const Route = createFileRoute('/api/oauth/revoke')({
  server: {
    handlers: {
      POST: ({ request }) => receiveOAuthRevoke(request),
      OPTIONS: () => corsPreflight(),
    },
  },
})
