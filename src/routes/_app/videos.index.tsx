import { createFileRoute, notFound } from '@tanstack/react-router'
import { VideoList } from '#/components/videos'
import { slideFontLinks } from '#/lib/fonts'
import { fetchVideos } from '#/server/videos/functions'

export const Route = createFileRoute('/_app/videos/')({
  head: ({ match: { context: { i18n: { t } } } }) => ({ meta: [{ title: t('common.navVideos') }], links: slideFontLinks }),
  loader: async () => {
    const result = await fetchVideos({ data: {} })
    // The video-editing flag is off: the page doesn't exist.
    if (!result.ok) throw notFound()
    return { ...result, now: Date.now() }
  },
  gcTime: 0,
  component: VideosPage,
})

function VideosPage() {
  const { brandId, videos, now } = Route.useLoaderData()
  return <VideoList brandId={brandId} videos={videos} now={now} />
}
