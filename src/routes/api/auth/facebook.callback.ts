import { createFileRoute } from '@tanstack/react-router'
import { finishConnectRoute } from '#/server/social/connect-flow'

// A Valid OAuth Redirect URI of the Meta app's Facebook Login for Business: https://glendy.ai/api/auth/facebook/callback
export const Route = createFileRoute('/api/auth/facebook/callback')({
  server: { handlers: { GET: ({ request }) => finishConnectRoute('facebook', request) } },
})
