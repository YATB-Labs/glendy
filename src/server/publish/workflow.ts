// PublishWorkflow: posts one publish job through its platform's `run`, saving each status on the job row.
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers'
import type { PublishError } from '#/lib/publish'
import { captureServerException } from '#/server/posthog'
import { PlatformError } from '#/server/social/types'
import { pollSchedule } from '#/server/workflows'
import { jobExists, jobForRun, updateJob } from './jobs'
import { errorFor, PublishFailure, publishToken, type Json, type PublishContext } from './platforms'
import { PUBLISHERS } from './publishers'

export type PublishParams = { jobId: string }

const RETRY = { retries: { limit: 3, delay: '10 seconds', backoff: 'exponential' } } as const
const ONCE = { retries: { limit: 0, delay: '1 second' } } as const
/** 90 checks, 10 seconds apart (pollSchedule keeps the 15 minutes when WORKFLOW_POLL_SECONDS is lower): 15 minutes. TikTok can take minutes to process; a slow platform ends unconfirmed once the post call has run, and failed before it. */
const POLL_LIMIT = 90

type Failure = { code: PublishError; platformError: string | null; definite: boolean }
type Outcome<T> = { ok: true; value: T } | { ok: false; failure: Failure }

/** Where a step stands relative to the call that may post: before it, the call itself, or after it. */
type Phase = 'before' | 'posting' | 'after'

/**
 * How an error inside a step ends the job. Before the call that may post, every failure is definite. During
 * that call, only an answer the platform gave (an error with its code) is. After it, only a verdict the
 * platform reported on the post itself (`definite: true`) is; anything else leaves the job unconfirmed.
 */
function failureFor(error: unknown, phase: Phase, workflow: string): Failure {
  const definite = (answered: boolean) => phase === 'before' || (phase === 'posting' && answered)
  if (error instanceof PublishFailure) {
    const platformError = error.detail.platformError ?? null
    return { code: error.code, platformError, definite: error.detail.definite ?? definite(platformError !== null) }
  }
  if (error instanceof PlatformError) {
    const platformError = error.detail.code === undefined ? null : String(error.detail.code)
    return { code: errorFor(error), platformError, definite: definite(error.kind !== 'transient' && platformError !== null) }
  }
  console.error('publish step failed', String(error))
  captureServerException(error, 'workflow', { workflow })
  return { code: 'unknown', platformError: null, definite: definite(false) }
}

export class PublishWorkflow extends WorkflowEntrypoint<Env, PublishParams> {
  async run(event: WorkflowEvent<PublishParams>, step: WorkflowStep) {
    const { jobId } = event.payload
    const job = await step.do('job', () => jobForRun(jobId))
    const publisher = job && PUBLISHERS[job.platform]
    if (!job || !publisher) return { status: 'skipped' }
    // Set when a `once` or `mayPost` step starts: from then on an unexplained failure may have posted.
    let committed = false

    const ctx: PublishContext = {
      job,
      do: async (name, fn, options = {}) => {
        const once = Boolean(options.once)
        const posts = once || Boolean(options.mayPost)
        const phase: Phase = posts ? 'posting' : committed ? 'after' : 'before'
        if (posts) committed = true
        const outcome: Outcome<Json> = await step.do(name, once ? ONCE : RETRY, async ({ attempt }): Promise<Outcome<Json>> => {
          try {
            const token = await publishToken(job.socialAccountId, publisher.scope)
            // Its brand can be deleted while it runs, and the token may come from another brand's connection. Checked last,
            // because refreshing a token takes a while.
            if (!(await jobExists(jobId))) throw new PublishFailure('not_found', { definite: true })
            return { ok: true, value: await fn(token) }
          } catch (error) {
            // Let Workflows retry what can pass on its own.
            if (!once && error instanceof PlatformError && error.kind === 'transient') throw error
            // A refused retry says nothing about the attempt before it, whose answer was lost and which may have posted.
            return { ok: false, failure: failureFor(error, posts && attempt > 1 ? 'after' : phase, event.workflowName) }
          }
        })
        if (!outcome.ok) throw new PublishFailure(outcome.failure.code, outcome.failure)
        return outcome.value as never
      },
      progress: (status, remoteId) => step.do(`progress:${status}`, () => updateJob(jobId, { status, remoteId })),
      poll: async (name, check) => {
        const schedule = pollSchedule(POLL_LIMIT)
        for (let n = 0; n < schedule.checks; n++) {
          const result = await ctx.do(`${name}:${n}`, check)
          if (result !== null) return result
          await step.sleep(`${name}:wait:${n}`, schedule.waitMs)
        }
        // Before the call that may post, nothing posted: the job failed. After it, the post may exist.
        throw new PublishFailure('timed_out')
      },
    }

    try {
      const published = await publisher.run(ctx)
      await step.do('published', () => updateJob(jobId, { status: 'published', ...published }))
      return { status: 'published' }
    } catch (error) {
      captureServerException(error, 'workflow', { workflow: event.workflowName })
      const failure: Failure =
        error instanceof PublishFailure
          ? { code: error.code, platformError: error.detail.platformError ?? null, definite: error.detail.definite ?? !committed }
          : // A step that ran out of retries.
            { code: 'platform_unavailable', platformError: null, definite: !committed }
      const status = failure.definite ? 'failed' : 'unconfirmed'
      await step.do('finished', () => updateJob(jobId, { status, errorCode: failure.code, platformError: failure.platformError }))
      return { status }
    }
  }
}
