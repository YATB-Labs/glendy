import { createFileRoute } from '@tanstack/react-router'
import { startConnectRoute } from '#/server/social/connect-flow'

// A static path, so it takes precedence over Better Auth's /api/auth/$ catch-all.
export const Route = createFileRoute('/api/auth/instagram')({
  server: { handlers: { GET: ({ request }) => startConnectRoute('instagram', request) } },
})
