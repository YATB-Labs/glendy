// Worker entry. TanStack Start serves every request; the cron handler and Workflow classes
// (docs/design/creator-profile-onboarding.md 5.6) are added here as named exports.
import handler from '@tanstack/react-start/server-entry'

export { ConversionWorkflow } from '#/server/carousel/workflow'
export { PublishWorkflow } from '#/server/publish/workflow'
export { AccountSyncWorkflow } from '#/server/sync/account-sync'

export default {
  fetch: (request) => handler.fetch(request),
} satisfies ExportedHandler<Env>
