// The editor while the draft is written, or after it failed (docs/design/carousel-editor.md, "States and failures"): the
// steps Glendy takes on this carousel live in its panel, the prep step while the video gets ready, the slides
// built in front of the creator from carousel.progress, each layer drawn by Glendy's cursor as the model writes it,
// and the layers of the slide Glendy is on.
import { useRouter } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { useNavSlot } from '#/components/app-nav'
import { CarouselFailedCard, Cover, STEPS, STEP_OF } from '#/components/carousel'
import { GlendyMark } from '#/components/glendy-mark'
import { CARD, buttonClass } from '#/components/ui'
import { isFinal, type CarouselProgress, type ConversationMessageView, type TaskView } from '#/lib/carousel'
import type { CarouselView } from '#/server/carousel/carousels'
import type { Prep } from '#/server/carousel/editor'
import type { PostSummary } from '#/server/carousel/boards'
import { fetchDraftLive } from '#/server/carousel/functions'
import { EditorPage, TopBar } from './chrome'
import { Conversation } from './conversation'
import { LayerFeed, Slots, chipOf } from './live-slots'

type PendingProps = {
  carousel: CarouselView
  /** The steps Glendy took on the carousel so far: its task's chat. */
  messages: ConversationMessageView[]
  /** The task that drafts the carousel, which Try again runs again. */
  task: TaskView | null
  /** The video's post, whose cover shows while Glendy watches it; null on a board started from scratch. */
  post: PostSummary | null
  /** The source video's prep: the draft waits here until its video is ready. */
  prep: Prep
  /** "My video · TikTok · 0:48", in the request. */
  videoLine: string
}

// Often enough for layers that arrive a second apart and for Glendy's reply as it writes it.
const LIVE_MS = 800

type Live = { progress: CarouselProgress | null; messages: ConversationMessageView[]; prep: Prep; task: TaskView | null }

/**
 * The draft's progress, its task's chat with Glendy's live reply, the task, and the video's prep, read together every LIVE_MS
 * while the draft waits or is written; the page reloads once the video's prep ends or the draft is done or failed. An
 * unchanged read keeps the state it had, so the slides render only when something changed.
 */
function useDraftLive({ carousel, messages, prep, task }: Pick<PendingProps, 'carousel' | 'messages' | 'prep' | 'task'>) {
  const router = useRouter()
  const [live, setLive] = useState<(Live & { key: string }) | null>(null)
  // A reload's data is newer than the last read, as after Try again on a failed video.
  const [loaded, setLoaded] = useState(prep)
  if (loaded !== prep) {
    setLoaded(prep)
    setLive(null)
  }
  const prepping = !isFinal(prep.status)
  useEffect(() => {
    if (carousel.status !== 'generating') return
    let timer: ReturnType<typeof setTimeout> | undefined
    let stopped = false
    const read = async () => {
      const result = await fetchDraftLive({ data: { boardId: carousel.boardId, carouselId: carousel.id } }).catch(() => null)
      if (stopped) return
      if (result?.ok) {
        const next = { progress: result.carousel.progress, messages: result.messages, prep: result.prep, task: result.task }
        const key = JSON.stringify(next)
        setLive((now) => (now?.key === key ? now : { ...next, key }))
        if (result.carousel.status !== 'generating' || (prepping && isFinal(result.prep.status))) return void router.invalidate()
      }
      timer = setTimeout(() => void read(), LIVE_MS)
    }
    timer = setTimeout(() => void read(), LIVE_MS)
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [carousel.id, carousel.boardId, carousel.status, prepping, router])
  return live ?? { progress: carousel.progress, messages, prep, task }
}

/**
 * Before the outline: the video's cover, once downloaded, with a scan line passing over it, while Glendy preps and
 * watches it; Glendy thinking on a board with no video.
 */
function Reading({ progress, post, step }: { progress: CarouselProgress | null; post: Pick<PostSummary, 'id' | 'hasCover'> | null; step: string | null }) {
  return (
    <div className="mx-auto flex max-w-sm flex-col items-center gap-4 text-center">
      {post ? (
        <div className="relative w-56 overflow-hidden rounded-2xl bg-zinc-900 shadow-soft">
          <Cover post={post} className="w-full opacity-90" />
          <span aria-hidden className="absolute inset-x-0 top-0 h-1/5 bg-gradient-to-b from-transparent to-brand-500/50 motion-safe:animate-scan" />
        </div>
      ) : (
        <GlendyMark size={96} mood="thinking" />
      )}
      <p className="text-sm text-zinc-600">
        {progress ? 'Planning the story from what you said.' : step ? `${step}.` : post ? 'Watching your video from start to finish.' : 'Reading what you wrote.'}
      </p>
    </div>
  )
}

export function Pending({ carousel, messages, post, videoLine, prep: loaded, task }: PendingProps) {
  const live = useDraftLive({ carousel, messages, prep: loaded, task })
  const { progress, prep } = live
  const failed = carousel.status === 'failed'
  const step = isFinal(prep.status) ? null : STEPS[STEP_OF[prep.status]]
  const { navShown } = useNavSlot()
  const waiting = live.messages.length > 1 ? 'Thinking' : 'Watching your video and reading your style'
  const conversation = <Conversation messages={live.messages} videoLine={videoLine} waiting={waiting} />
  return (
    <EditorPage mood={failed ? 'idle' : 'thinking'} panel={failed ? null : conversation}>
      <TopBar carousel={carousel} title={carousel.title || progress?.plan?.title || (failed ? 'Untitled carousel' : 'Writing your slides…')}>
        {!failed && (
          <>
            <span role="status" className="ml-auto min-w-0 truncate rounded-full bg-brand-50 px-3 py-1 text-xs font-medium text-brand-700 max-sm:max-w-40">
              {chipOf(progress, step)}
            </span>
            <button type="button" disabled className={buttonClass('primary', 'sm')}>
              Export
            </button>
          </>
        )}
      </TopBar>
      <div className="flex min-h-0 flex-1">
        <section aria-label="Slides" className="min-w-0 flex-1 overflow-y-auto bg-zinc-50 p-4 sm:p-8">
          {failed ? (
            <div className="flex min-h-full items-center justify-center">
              <CarouselFailedCard carousel={carousel} taskId={live.task?.id} className="max-w-md" />
            </div>
          ) : (
            <>
              <div className={`mx-auto mb-6 max-h-80 max-w-3xl overflow-y-auto p-4 ${CARD} ${navShown ? '' : 'lg:hidden'}`}>{conversation}</div>
              {progress?.plan ? <Slots progress={progress} /> : <Reading progress={progress} post={post} step={step} />}
              <p className="mt-8 text-center text-sm text-zinc-500">A few minutes. You can leave this page.</p>
            </>
          )}
        </section>
        {!failed && (
          <aside aria-label="Layers" className="hidden w-[340px] shrink-0 overflow-y-auto border-l border-zinc-100 p-4 lg:block">
            <LayerFeed progress={progress} />
          </aside>
        )}
      </div>
    </EditorPage>
  )
}
