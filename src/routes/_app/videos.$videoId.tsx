import { createFileRoute, notFound } from '@tanstack/react-router'
import { z } from 'zod'
import { VideoDetail } from '#/components/video-detail'
import { fetchVideo, fetchVideoComments } from '#/server/videos/functions'

export const Route = createFileRoute('/_app/videos/$videoId')({
  // The version in the player; the latest when it's left out.
  validateSearch: z.object({ v: z.number().int().positive().optional().catch(undefined) }),
  loader: async ({ params }) => {
    const [result, reviewed] = await Promise.all([fetchVideo({ data: { videoId: params.videoId } }), fetchVideoComments({ data: { videoId: params.videoId, status: 'all' } })])
    // No such video, or the video-editing flag is off: the page doesn't exist.
    if (!result.ok || !reviewed.ok) throw notFound()
    return { ...result, comments: reviewed.comments, now: Date.now() }
  },
  gcTime: 0,
  head: ({ loaderData, match: { context: { i18n: { t } } } }) => ({ meta: [{ title: loaderData?.video.title ?? t('common.navVideos') }] }),
  component: VideoPage,
})

function VideoPage() {
  const { video, assets, drafts, comments, now } = Route.useLoaderData()
  const { v } = Route.useSearch()
  return <VideoDetail video={video} assets={assets} drafts={drafts} comments={comments} version={v} now={now} />
}
