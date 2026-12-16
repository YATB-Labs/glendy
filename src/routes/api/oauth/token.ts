import { createFileRoute } from '@tanstack/react-router'
import { corsPreflight, receiveOAuthToken } from '#/server/mcp/http'

export const Route = createFileRoute('/api/oauth/token')({
  server: {
    handlers: {
      POST: ({ request }) => receiveOAuthToken(request),
      OPTIONS: () => corsPreflight(),
    },
  },
})
