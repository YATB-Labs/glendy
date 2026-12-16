import { createFileRoute } from '@tanstack/react-router'
import { corsPreflight, serveAuthorizationServerMetadata } from '#/server/mcp/http'

export const Route = createFileRoute('/.well-known/oauth-authorization-server')({
  server: {
    handlers: {
      GET: () => serveAuthorizationServerMetadata(),
      OPTIONS: () => corsPreflight(),
    },
  },
})
