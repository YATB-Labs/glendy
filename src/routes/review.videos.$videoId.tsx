import { createFileRoute, notFound, useRouter } from '@tanstack/react-router'
import { useEffect, useEffectEvent, useState } from 'react'
import { z } from 'zod'
import { FormError } from '#/components/ui'
import { VideoDetail } from '#/components/video-detail'
import { useI18n } from '#/i18n/react'
import { fetchVideoReview } from '#/server/videos/functions'

const POLL_MS = 5000

// One video and nothing else of the app, for public/video-review.mjs to show on the creator's own computer. It holds the
// key: without one, this page doesn't exist.
export const Route = createFileRoute('/review/videos/$videoId')({
  validateSearch: z.object({ v: z.number().int().positive().optional().catch(undefined) }),
  loader: async ({ params }) => {
    const review = await fetchVideoReview({ data: { videoId: params.videoId } })
    if (!review.ok) throw notFound()
    return { review, now: Date.now() }
  },
  gcTime: 0,
  // useLive reloads it. By itself it would when a version is clicked, and offline that puts an error in place of the page.
  staleTime: Infinity,
  head: ({ loaderData, match: { context: { i18n: { t } } } }) => ({ meta: [{ title: loaderData?.review.video.title ?? t('common.navVideos') }, { name: 'robots', content: 'noindex' }] }),
  component: ReviewPage,
})

/** Shows what the agent adds while the page is open. Returns whether it can still be reached. */
function useLive() {
  const { videoId } = Route.useParams()
  const { review } = Route.useLoaderData()
  const { v } = Route.useSearch()
  const navigate = Route.useNavigate()
  const router = useRouter()
  const [connected, setConnected] = useState(true)
  const check = useEffectEvent(async () => {
    if (document.hidden) return
    // Asked first, and loaded only when it differs: a load that fails puts an error in place of the page.
    const next = await fetchVideoReview({ data: { videoId } }).catch(() => null)
    setConnected(next?.ok === true)
    if (!next?.ok || JSON.stringify(next) === JSON.stringify(review)) return
    // A new version joins the list, and the one being watched stays in the player.
    const watched = review.drafts[0]?.versionNumber
    if (v === undefined && watched && next.drafts[0]?.versionNumber !== watched) await navigate({ search: { v: watched }, replace: true, resetScroll: false })
    await router.invalidate()
  })
  useEffect(() => {
    const timer = setInterval(() => void check(), POLL_MS)
    return () => clearInterval(timer)
  }, [])
  return connected
}

function ReviewPage() {
  const { t } = useI18n()
  const { review, now } = Route.useLoaderData()
  const { v } = Route.useSearch()
  const connected = useLive()
  return (
    <>
      {!connected && (
        <div className="sticky top-0 z-10 bg-white px-4 py-3">
          <FormError message={t('videos.disconnected')} />
        </div>
      )}
      <VideoDetail video={review.video} assets={review.assets} drafts={review.drafts} comments={review.comments} version={v} now={now} shared={review.shared} review />
    </>
  )
}
