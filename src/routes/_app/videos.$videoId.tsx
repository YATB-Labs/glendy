import { createFileRoute, notFound } from '@tanstack/react-router'
import { z } from 'zod'
import { VideoDetail } from '#/components/video-detail'
import { fetchVideo, fetchVideoComments, videoSharingFn } from '#/server/videos/functions'

export const Route = createFileRoute('/_app/videos/$videoId')({
  // The version in the player; the latest when it's left out.
  // `share` opens the Share window, from the email about someone who asks for access.
  validateSearch: z.object({ v: z.number().int().positive().optional().catch(undefined), share: z.literal(1).optional().catch(undefined) }),
  loader: async ({ params: { videoId }, location }) => {
    const [result, reviewed, shared] = await Promise.all([
      fetchVideo({ data: { videoId } }),
      fetchVideoComments({ data: { videoId, status: 'all' } }),
      'share' in location.search && location.search.share === 1 ? videoSharingFn({ data: { videoId } }).catch(() => null) : undefined,
    ])
    // No such video, or the video-editing flag is off: the page doesn't exist.
    if (!result.ok || !reviewed.ok) throw notFound()
    return { ...result, comments: reviewed.comments, sharing: shared && (shared.ok ? shared.sharing : null), now: Date.now() }
  },
  gcTime: 0,
  head: ({ loaderData, match: { context: { i18n: { t } } } }) => ({ meta: [{ title: loaderData?.video.title ?? t('common.navVideos') }] }),
  component: VideoPage,
})

function VideoPage() {
  const { video, assets, drafts, comments, shared, accessRequestCount, sharing, now } = Route.useLoaderData()
  const { v } = Route.useSearch()
  // By video, so that nothing of one, such as a reply that failed to send, stays on the next.
  return <VideoDetail key={video.id} video={video} assets={assets} drafts={drafts} comments={comments} version={v} now={now} shared={shared} requestCount={accessRequestCount} sharing={sharing} />
}
