import { createFileRoute, notFound } from '@tanstack/react-router'
import { z } from 'zod'
import { VideoDetail } from '#/components/video-detail'
import { fetchVideo } from '#/server/videos/functions'

export const Route = createFileRoute('/_app/videos/$videoId')({
  // The version in the player; the latest when it's left out.
  validateSearch: z.object({ v: z.number().int().positive().optional().catch(undefined) }),
  loader: async ({ params }) => {
    const result = await fetchVideo({ data: { videoId: params.videoId } })
    // No such video, or the video-editing flag is off: the page doesn't exist.
    if (!result.ok) throw notFound()
    return { ...result, now: Date.now() }
  },
  gcTime: 0,
  head: ({ loaderData, match: { context: { i18n: { t } } } }) => ({ meta: [{ title: loaderData?.video.title ?? t('common.navVideos') }] }),
  component: VideoPage,
})

function VideoPage() {
  const { video, assets, drafts, now } = Route.useLoaderData()
  const { v } = Route.useSearch()
  return <VideoDetail video={video} assets={assets} drafts={drafts} version={v} now={now} />
}
