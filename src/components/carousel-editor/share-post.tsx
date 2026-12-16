// Post (docs/design/carousel-editor.md, "Export and download"): the Share sheet's Post tab is the composer's PostForm
// over the picked slides. One Post click saves the edits and makes one server call, which saves a publish job per
// account. The server draws the slides and posts them; the sheet only follows the jobs, so it may close at any time.
// Reopened, it follows the ones still going.
import { useEffect, useState } from 'react'
import { isLive } from '#/components/publish'
import { postTargets, type Choice } from '#/components/composer/composer-state'
import type { Targets } from '#/components/composer/post-form'
import type { PostStep } from '#/components/composer/post-progress'
import type { CarouselSync } from '#/lib/carousel-sync'
import { getPublishJobs, publishCarousel } from '#/server/publish/functions'
import type { JobView } from '#/server/publish/jobs'
import type { Failure } from './share-export'

/** Where a Post is: choosing, sent, or stopped before any job. */
export type ShareStep = { at: 'compose' } | PostStep | { at: 'failed'; error: Failure }

/** What one Post sent, which a Try again sends again for an account that got no job. */
export type SentPost = {
  request: { postId: string; carouselId: string; revision: number; ordinals: number[]; caption: string; scheduledAt?: Date }
  targets: ReturnType<typeof postTargets>
}

/** This carousel's posts still on their way when the sheet opens, the newest per account, or null until known. */
export function useRunningPosts(brandId: string, carouselId: string) {
  const [running, setRunning] = useState<JobView[] | null>(null)
  useEffect(() => {
    let ignore = false
    getPublishJobs({ data: { brandId, carouselId } })
      .then((result) => {
        const live = result.ok ? result.jobs.filter((job) => isLive(job.status)) : []
        if (!ignore) setRunning(live.filter((job, i) => live.findIndex((j) => j.accountId === job.accountId) === i))
      })
      .catch(() => !ignore && setRunning([]))
    return () => {
      ignore = true
    }
  }, [brandId, carouselId])
  return running
}

/** The sheet's view of posts it found running: one row per account it can still show. */
export function resumedPost(running: JobView[] | null, targets: Targets): ShareStep | null {
  if (!running?.length || targets.at !== 'ready') return null
  const accounts = targets.targets.filter((t) => running.some((job) => job.accountId === t.accountId))
  return accounts.length ? { at: 'posting', accounts, jobs: running, errors: {}, first: false } : null
}

/**
 * One Post click: saves the last edit, then one call. `postId` and `jobIds`, one job id per account filled as accounts
 * need them, belong to this attempt, so a click repeated after a failure asks for the same post and nothing posts twice.
 */
export async function sendPost(p: {
  postId: string
  carouselId: string
  sync: CarouselSync
  picked: number[]
  caption: string
  scheduledAt?: Date | null
  active: Choice[]
  jobIds: Record<string, string>
}): Promise<{ step: ShareStep; sent: SentPost | null }> {
  try {
    await p.sync.whenSaved()
    const request = {
      postId: p.postId,
      carouselId: p.carouselId,
      revision: p.sync.getState().revision,
      ordinals: p.picked,
      caption: p.caption,
      ...(p.scheduledAt ? { scheduledAt: p.scheduledAt } : {}),
    }
    const targets = postTargets(p.active, p.jobIds)
    const result = await publishCarousel({ data: { ...request, targets } })
    if (!result.ok) return { step: { at: 'failed', error: result.error }, sent: null }
    return {
      step: {
        at: 'posting',
        accounts: p.active.map((c) => c.target),
        jobs: result.posts.flatMap((post) => (post.ok ? [post.job] : [])),
        errors: Object.fromEntries(result.posts.flatMap((post) => (post.ok ? [] : [[post.accountId, post.error]]))),
        first: result.first,
        scheduledAt: p.scheduledAt ?? null,
      },
      sent: { request, targets },
    }
  } catch {
    return { step: { at: 'failed', error: 'unreachable' }, sent: null }
  }
}

/** Try again for an account that got no job: the same Post for that account alone. */
export async function postAgain(sent: SentPost | null, accountId: string, jobId: string) {
  const target = sent?.targets.find((t) => t.accountId === accountId)
  if (!sent || !target) return null
  const result = await publishCarousel({ data: { ...sent.request, targets: [{ ...target, jobId }] } })
  return result.ok ? result.posts[0] : null
}
