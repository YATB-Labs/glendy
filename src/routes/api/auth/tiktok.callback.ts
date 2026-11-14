import { createFileRoute } from '@tanstack/react-router'
import { finishConnectRoute } from '#/server/social/connect-flow'

// The redirect URI registered on the TikTok app: https://glendy.ai/api/auth/tiktok/callback
export const Route = createFileRoute('/api/auth/tiktok/callback')({
  server: { handlers: { GET: ({ request }) => finishConnectRoute('tiktok', request) } },
})
