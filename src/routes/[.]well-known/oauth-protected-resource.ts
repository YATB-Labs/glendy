import { createFileRoute } from '@tanstack/react-router'
import { corsPreflight, serveProtectedResourceMetadata } from '#/server/mcp/http'

export const Route = createFileRoute('/.well-known/oauth-protected-resource')({
  server: {
    handlers: {
      GET: () => serveProtectedResourceMetadata(),
      OPTIONS: () => corsPreflight(),
    },
  },
})
