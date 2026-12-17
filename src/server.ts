// Worker entry. TanStack Start serves every request; the cron handler and Workflow classes
// (docs/design/creator-profile-onboarding.md 5.6) are added here as named exports.
import handler from '@tanstack/react-start/server-entry'
import { handleCarouselLiveRequest, matchCarouselLivePath } from '#/server/carousel/live'
import { pruneMediaUploads } from '#/server/library/media-upload'
import { pruneExpiredOAuthRows } from '#/server/mcp/oauth'
import { pruneOldMcpUsage } from '#/server/mcp/quota'
import { captureServerException } from '#/server/posthog'
import { dispatchDuePosts } from '#/server/publish/schedule'
import { recoverReplies } from '#/server/replies/recover'

// The containers package routes a container's outbound requests (MediaProcessor's r2.internal) through this export.
export { ContainerProxy } from '@cloudflare/containers'
export { CarouselLive } from '#/server/carousel/live-room'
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
      const url = new URL(request.url)
      const liveCarouselId = matchCarouselLivePath(url.pathname)
      if (liveCarouselId) return await handleCarouselLiveRequest(request, liveCarouselId)
      const response = await handler.fetch(request)
      if (url.pathname === '/oauth/authorize') {
        const headers = new Headers(response.headers)
        headers.set('x-frame-options', 'DENY')
        headers.set('content-security-policy', "frame-ancestors 'none'")
        return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
      }
      return response
    } catch (error) {
      if (error instanceof Error && !request.signal.aborted) captureServerException(error, 'worker')
      throw error
    }
  },
  // Every five minutes (triggers.crons in wrangler.jsonc).
  scheduled: (_controller, _env, ctx) =>
    ctx.waitUntil(Promise.all([dispatchDuePosts(), recoverReplies(), pruneExpiredOAuthRows(), pruneOldMcpUsage(), pruneMediaUploads()]).then(() => undefined)),
} satisfies ExportedHandler<Env>
