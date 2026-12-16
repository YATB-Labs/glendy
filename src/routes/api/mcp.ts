import { createFileRoute } from '@tanstack/react-router'
import { corsPreflight, receiveMcpRequest, receiveUnsupportedMcpMethod } from '#/server/mcp/http'

export const Route = createFileRoute('/api/mcp')({
  server: {
    handlers: {
      POST: ({ request }) => receiveMcpRequest(request),
      GET: ({ request }) => receiveUnsupportedMcpMethod(request),
      DELETE: ({ request }) => receiveUnsupportedMcpMethod(request),
      OPTIONS: () => corsPreflight(),
    },
  },
})
