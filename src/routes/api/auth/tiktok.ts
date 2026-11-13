import { createFileRoute } from '@tanstack/react-router'
import { startTiktokConnect } from '#/server/social/connect-flow'

// A static path, so it takes precedence over Better Auth's /api/auth/$ catch-all.
export const Route = createFileRoute('/api/auth/tiktok')({
  server: { handlers: { GET: ({ request }) => startTiktokConnect(request) } },
})
