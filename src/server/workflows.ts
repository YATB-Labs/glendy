// What every Workflow shares: its retry policy, starting an instance once, stopping one, and known failures that a
// step returns as data instead of throwing, so Workflows doesn't retry what can't pass.
import { env, type WorkflowEvent, type WorkflowStep, type WorkflowStepContext } from 'cloudflare:workers'
import { captureServerException, markReported } from '#/server/posthog'

export const RETRY = { retries: { limit: 3, delay: '10 seconds', backoff: 'exponential' } } as const

/**
 * The waits of a poll that checks up to `checks` times, 10 seconds apart. Local dev sets WORKFLOW_POLL_SECONDS lower,
 * since the fake platforms answer at once; the poll then checks more often over the same total time.
 */
export function pollSchedule(checks: number) {
  const seconds = Number(env.WORKFLOW_POLL_SECONDS) || 10
  return { checks: Math.ceil((checks * 10) / seconds), waitMs: seconds * 1000 }
}

/** Starts the instance `id`, or finds the one already started, so a retried call never runs the work twice. */
export async function startOnce<P>(binding: Workflow<P>, id: string, params: P) {
  await binding.create({ id, params }).catch((error: unknown) => {
    // Miniflare says "already exists"; the error code is instance.already_exists.
    if (!/already.exists/i.test(String(error))) throw error
  })
}

/** Stops the instance `id` if it is still running. A finished or never-started one is fine. */
export async function stopIfRunning(binding: Pick<Workflow, 'get'>, id: string) {
  await binding
    .get(id)
    .then((instance) => instance.terminate())
    .catch(() => {})
}

type Known<C extends string> = new (code: C, detail: string | null) => Error & { code: C; detail: string | null }

export type Outcome<T, C extends string> = { ok: true; value: T } | { ok: false; code: C; detail: string | null }

/** Runs `fn`, returning a `Failure` it throws as data. Anything else still throws, so the step retries it. */
export async function outcome<T, C extends string>(fn: () => Promise<T>, Failure: Known<C>): Promise<Outcome<T, C>> {
  try {
    return { ok: true, value: await fn() }
  } catch (error) {
    if (error instanceof Failure) return { ok: false, code: error.code, detail: error.detail }
    throw error
  }
}

/** The step's value, or its known failure thrown again outside the step. */
export function unwrap<T, C extends string>(result: Outcome<T, C>, Failure: Known<C>): T {
  if (!result.ok) throw new Failure(result.code, result.detail)
  return result.value
}

/** A row's Workflow instance for one attempt. A retry is a new attempt, so it gets a fresh instance. */
export const instanceId = (rowId: string, attempt: number) => `${rowId}-${attempt}`

/** Whether the engine rejected because the instance was paused or terminated, or hibernates while it sleeps
 *  ("Grace period complete") and runs again when it wakes. Neither is a failure. */
const stopped = (error: unknown) => error instanceof Error && /^Aborting engine: (User called|Grace period complete)/.test(error.message)

/**
 * `step`, reporting what makes a step give up. The callback is the only place with the real stack and class: an error
 * loses both when the engine hands it back to run(). Earlier attempts stay silent, and a rejection is marked so no
 * later catch reports it again.
 */
function trackedStep(step: WorkflowStep, workflow: string): WorkflowStep {
  // The real step can be an RPC stub, so its methods are called on it, never detached.
  const real = step as unknown as Record<'do' | 'sleep' | 'sleepUntil' | 'waitForEvent', (...args: unknown[]) => Promise<unknown>>
  return {
    do: async (name: string, ...args: unknown[]) => {
      const properties = { workflow, step: name }
      const at = args.findIndex((arg) => typeof arg === 'function')
      const callback = args[at] as (ctx?: WorkflowStepContext) => unknown
      // Stays false for a cached rejection, which an earlier run already reported.
      let started = false
      let threw = false
      args[at] = async (ctx?: WorkflowStepContext) => {
        started = true
        threw = false
        try {
          return await callback(ctx)
        } catch (error) {
          const last = !ctx || ctx.attempt > (ctx.config.retries?.limit ?? 0) || (error as Error | undefined)?.name === 'NonRetryableError'
          if (last) {
            threw = true
            captureServerException(error, 'workflow', properties)
          }
          throw error
        }
      }
      try {
        return await real.do(name, ...args)
      } catch (error) {
        // A timeout or an unserialisable result: the callback had nothing to report.
        if (started && !threw && !stopped(error)) captureServerException(error, 'workflow', properties)
        markReported(error)
        throw error
      }
    },
    sleep: (...args: unknown[]) => real.sleep(...args),
    sleepUntil: (...args: unknown[]) => real.sleepUntil(...args),
    waitForEvent: (...args: unknown[]) => real.waitForEvent(...args),
  } as unknown as WorkflowStep
}

// A mixin's constructor has to take any[].
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type WorkflowClass = new (...args: any[]) => { run(event: WorkflowEvent<any>, step: WorkflowStep): Promise<unknown> }

/** A Workflow class that reports its unexpected failures to Error Tracking. src/server.ts exports every one through it. */
export function trackWorkflow<C extends WorkflowClass>(Workflow: C): C {
  return class extends Workflow {
    override async run(event: WorkflowEvent<unknown>, step: WorkflowStep) {
      try {
        return await super.run(event, trackedStep(step, event.workflowName))
      } catch (error) {
        if (!stopped(error)) captureServerException(error, 'workflow', { workflow: event.workflowName })
        throw error
      }
    }
  }
}
