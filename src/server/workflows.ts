// What every Workflow shares: its retry policy, starting an instance once, stopping one, and known failures that a
// step returns as data instead of throwing, so Workflows doesn't retry what can't pass.
import { env } from 'cloudflare:workers'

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
