import { createFileRoute } from '@tanstack/react-router'
import { finishConnectRoute } from '#/server/social/connect-flow'

// The redirect URI registered on the Google client: <origin>/api/auth/youtube/callback
export const Route = createFileRoute('/api/auth/youtube/callback')({
  server: { handlers: { GET: ({ request }) => finishConnectRoute('youtube', request) } },
})
