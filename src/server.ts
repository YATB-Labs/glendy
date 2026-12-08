// Worker entry. TanStack Start serves every request; the cron handler and Workflow classes
// (docs/design/creator-profile-onboarding.md 5.6) are added here as named exports.
import handler from '@tanstack/react-start/server-entry'
import { captureServerException } from '#/server/posthog'
import { recoverReplies } from '#/server/replies/recover'

// The containers package routes a container's outbound requests (MediaProcessor's r2.internal) through this export.
export { ContainerProxy } from '@cloudflare/containers'
export { MediaProcessor } from '#/server/carousel/processor'
export { CarouselWorkflow } from '#/server/carousel/carousel-workflow'
export { ExportWorkflow } from '#/server/carousel/export-workflow'
export { AssetAnalyzeWorkflow } from '#/server/library/analyze-workflow'
export { PhotoEditWorkflow } from '#/server/carousel/photo-edit-workflow'
export { CarouselAskWorkflow, TakeRequestWorkflow, TakeWorkflow } from '#/server/carousel/take-workflows'
export { ConversionWorkflow } from '#/server/carousel/workflow'
export { PostWorkflow } from '#/server/posts/workflow'
export { PublishWorkflow } from '#/server/publish/workflow'
export { ReplyWorkflow } from '#/server/replies/workflow'
export { AccountSyncWorkflow } from '#/server/sync/account-sync'

export default {
  async fetch(request) {
    try {
      return await handler.fetch(request)
    } catch (error) {
      if (error instanceof Error && !request.signal.aborted) captureServerException(error, 'worker')
      throw error
    }
  },
  // Every five minutes (triggers.crons in wrangler.jsonc).
  scheduled: (_controller, _env, ctx) => ctx.waitUntil(recoverReplies().then(() => undefined)),
} satisfies ExportedHandler<Env>
