import { createFileRoute, notFound } from '@tanstack/react-router'
import { z } from 'zod'
import { VideoDetail } from '#/components/video-detail'
import { slideFontLinks } from '#/lib/fonts'
import { fetchVideo, fetchVideoComments } from '#/server/videos/functions'

export const Route = createFileRoute('/_app/videos/$videoId')({
  // v is the version in the player; the latest when it's left out. tab is the one a board of thumbnails leads back to.
  validateSearch: z.object({ v: z.number().int().positive().optional().catch(undefined), tab: z.literal('thumbnails').optional().catch(undefined) }),
  loader: async ({ params }) => {
    const [result, reviewed] = await Promise.all([fetchVideo({ data: { videoId: params.videoId } }), fetchVideoComments({ data: { videoId: params.videoId, status: 'all' } })])
    // No such video, or the video-editing flag is off: the page doesn't exist.
    if (!result.ok || !reviewed.ok) throw notFound()
    return { ...result, comments: reviewed.comments, now: Date.now() }
  },
  gcTime: 0,
  head: ({ loaderData, match: { context: { i18n: { t } } } }) => ({ meta: [{ title: loaderData?.video.title ?? t('common.navVideos') }], links: slideFontLinks }),
  component: VideoPage,
})

function VideoPage() {
  const { video, assets, drafts, comments, thumbnails, now } = Route.useLoaderData()
  const { v, tab } = Route.useSearch()
  return <VideoDetail video={video} assets={assets} drafts={drafts} comments={comments} thumbnails={thumbnails} version={v} tab={tab} now={now} />
}
