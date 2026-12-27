// Worker entry. TanStack Start serves every request; the cron handler and Workflow classes
// (docs/design/creator-profile-onboarding.md 5.6) are added here as named exports.
import { WorkerEntrypoint } from 'cloudflare:workers'
import handler from '@tanstack/react-start/server-entry'
import { handleCarouselLiveRequest, matchCarouselLivePath } from '#/server/carousel/live'
import { englishRedirect } from '#/i18n/urls'
import { runScheduled } from '#/server/cron'
import { captureServerException } from '#/server/posthog'
import { httpsRedirect, isProductionHost } from '#/server/https'
import { sharedRequest, sharedResponse } from '#/server/shared-page'
import { trackWorkflow } from '#/server/workflows'
import { CarouselWorkflow as CarouselWorkflowBase } from '#/server/carousel/carousel-workflow'
import { ExportWorkflow as ExportWorkflowBase } from '#/server/carousel/export-workflow'
import { AssetAnalyzeWorkflow as AssetAnalyzeWorkflowBase } from '#/server/library/analyze-workflow'
import { ImageGenerateWorkflow as ImageGenerateWorkflowBase } from '#/server/library/generate-image-workflow'
import { PhotoEditWorkflow as PhotoEditWorkflowBase } from '#/server/carousel/photo-edit-workflow'
import { CarouselAskWorkflow as CarouselAskWorkflowBase, TakeRequestWorkflow as TakeRequestWorkflowBase, TakeWorkflow as TakeWorkflowBase } from '#/server/carousel/take-workflows'
import { ConversionWorkflow as ConversionWorkflowBase } from '#/server/carousel/workflow'
import { PostWorkflow as PostWorkflowBase } from '#/server/posts/workflow'
import { VideoImportWorkflow as VideoImportWorkflowBase } from '#/server/publish/import-video'
import { PublishWorkflow as PublishWorkflowBase } from '#/server/publish/workflow'
import { ReplyWorkflow as ReplyWorkflowBase } from '#/server/replies/workflow'
import { AccountSyncWorkflow as AccountSyncWorkflowBase } from '#/server/sync/account-sync'

// The containers package routes a container's outbound requests (MediaProcessor's r2.internal) through this export.
export { ContainerProxy } from '@cloudflare/containers'
export { CarouselLive } from '#/server/carousel/live-room'
export { MediaProcessor } from '#/server/carousel/processor'
// Every Workflow goes through trackWorkflow, so its failures reach Error Tracking (workflows.test.ts checks the list).
export class CarouselWorkflow extends trackWorkflow(CarouselWorkflowBase) {}
export class ExportWorkflow extends trackWorkflow(ExportWorkflowBase) {}
export class AssetAnalyzeWorkflow extends trackWorkflow(AssetAnalyzeWorkflowBase) {}
export class ImageGenerateWorkflow extends trackWorkflow(ImageGenerateWorkflowBase) {}
export class PhotoEditWorkflow extends trackWorkflow(PhotoEditWorkflowBase) {}
export class CarouselAskWorkflow extends trackWorkflow(CarouselAskWorkflowBase) {}
export class TakeRequestWorkflow extends trackWorkflow(TakeRequestWorkflowBase) {}
export class TakeWorkflow extends trackWorkflow(TakeWorkflowBase) {}
export class ConversionWorkflow extends trackWorkflow(ConversionWorkflowBase) {}
export class PostWorkflow extends trackWorkflow(PostWorkflowBase) {}
export class VideoImportWorkflow extends trackWorkflow(VideoImportWorkflowBase) {}
export class PublishWorkflow extends trackWorkflow(PublishWorkflowBase) {}
export class ReplyWorkflow extends trackWorkflow(ReplyWorkflowBase) {}
export class AccountSyncWorkflow extends trackWorkflow(AccountSyncWorkflowBase) {}

/** Behind Workers Cache, unlike everything else here (src/server/shared-page.ts). */
export class SharedPage extends WorkerEntrypoint<Env> {
  async fetch(request: Request) {
    return sharedResponse(await handler.fetch(request))
  }
}

export default {
  async fetch(request, _env, ctx) {
    try {
      const url = new URL(request.url)
      const https = httpsRedirect(url)
      if (https) return Response.redirect(https, 301)
      const english = englishRedirect(url)
      if (english) return Response.redirect(english, 301)
      const liveCarouselId = matchCarouselLivePath(url.pathname)
      if (liveCarouselId) return await handleCarouselLiveRequest(request, liveCarouselId)
      const shared = sharedRequest(request)
      const response = await (shared ? ctx.exports.SharedPage.fetch(shared) : handler.fetch(request))
      const oauthAuthorize = url.pathname === '/oauth/authorize'
      const production = isProductionHost(url)
      if (oauthAuthorize || production) {
        const headers = new Headers(response.headers)
        if (oauthAuthorize) {
          headers.set('x-frame-options', 'DENY')
          headers.set('content-security-policy', "frame-ancestors 'none'")
        }
        // No includeSubDomains or preload: other subdomains, such as the dev tunnel, are not this Worker's.
        if (production) headers.set('strict-transport-security', 'max-age=31536000')
        return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
      }
      return response
    } catch (error) {
      if (!request.signal.aborted) captureServerException(error, 'worker')
      throw error
    }
  },
  // One job per cron in triggers.crons (src/server/cron.ts).
  scheduled: (controller, _env, ctx) => ctx.waitUntil(runScheduled(controller.cron)),
} satisfies ExportedHandler<Env>
