import { createFileRoute } from '@tanstack/react-router'
import { handleUpgradeRequest } from '#/server/billing/upgrade-route'

export const Route = createFileRoute('/billing_/upgrade')({
  server: { handlers: { GET: ({ request }) => handleUpgradeRequest(request) } },
})
