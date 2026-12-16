import { createFileRoute } from '@tanstack/react-router'
import { corsPreflight, receiveOAuthRegister } from '#/server/mcp/http'

export const Route = createFileRoute('/api/oauth/register')({
  server: {
    handlers: {
      POST: ({ request }) => receiveOAuthRegister(request),
      OPTIONS: () => corsPreflight(),
    },
  },
})
