// ReplyWorkflow: what one matched comment gets (src/server/replies/send.ts). Its instance id is the reply_event id, so a
// second start of the same event is a no-op. Ask first's link runs as its own instance, `{event}-link`, started by the tap.
// What a limit holds back waits for its lane's queue, `queue-{channel}-{account}-{when the lane opens}`.
import { env, WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers'
import { errorCode, log } from '#/server/log'
import { standIn } from '#/server/posthog'
import { RETRY, startOnce } from '#/server/workflows'
import { channelName, holdLane, nextInLine, renewLane, type Channel } from './limits'
import { accountOf, record, send, setAside } from './send'

export type ReplyParams = { eventId: string; action?: 'link' } | { action: 'queue'; channel: Channel; igId: string; at: number }

// The send moves to `calling` before the call that may post; a retry would send twice.
const ONCE = { retries: { limit: 0, delay: '1 second' } } as const
// Instagram's answer is known only here, so this outlasts a D1 outage of hours.
const RECORD = { retries: { limit: 10, delay: '10 seconds', backoff: 'exponential' } } as const
/** Sends per queue run, at about nine D1 queries each: D1 takes 1,000 from one invocation on Workers Paid. */
const QUEUE_RUN = 80

export class ReplyWorkflow extends WorkflowEntrypoint<Env, ReplyParams> {
  async run(event: WorkflowEvent<ReplyParams>, step: WorkflowStep) {
    const params = event.payload
    if (params.action === 'queue') return sendQueue(step, params)
    if (params.action === 'link') return sendNow(step, params.eventId, 'link-message', 'link')
    await sendNow(step, params.eventId, 'public-reply', 'reply')
    await sendNow(step, params.eventId, 'private-reply', 'dm')
  }
}

/**
 * One send: the call that may post runs once and its outcome is recorded in a retried step. A send that has to wait is
 * left to its lane's queue. An instance from before the queue, asleep between tries, wakes to its first try's recorded
 * wait, so it ends here too and never sends beside the queue.
 */
async function sendNow(step: WorkflowStep, eventId: string, name: string, channel: Channel) {
  const outcome = await step.do(name, ONCE, () => quiet(eventId, name, () => send(channel, eventId)))
  await step.do(`record-${name}`, RECORD, () => quiet(eventId, `record-${name}`, () => record(channel, eventId, outcome)))
  if (outcome.state !== 'waiting') return
  await step.do(`queue-${name}`, RETRY, () =>
    quiet(eventId, `queue-${name}`, async () => {
      const igId = await accountOf(eventId)
      if (igId) await startQueue(channel, igId)
    }),
  )
}

/**
 * A lane's queue: once the lane opens it sends what waits, oldest first and one at a time. It hands over to a new run when
 * a limit closes the lane or after QUEUE_RUN sends.
 * shortcut: about a send a second, enough for 750 an hour; send several at once if a public-reply backlog outgrows it.
 */
async function sendQueue(step: WorkflowStep, { channel, igId, at }: Extract<ReplyParams, { action: 'queue' }>) {
  if (at > Date.now()) await step.sleepUntil('open', new Date(at))
  const ended = { sent: 0, failed: 0, uncertain: 0, skipped: 0, waiting: 0, broken: 0 }
  const report = (outcome: 'drained' | 'limited' | 'run_full') =>
    log('info', 'Auto-reply queue run ended', { channel: channelName(channel), account_id: igId, opened_at: new Date(at).toISOString(), outcome, ...ended })
  let limited = false
  for (let n = 0; n < QUEUE_RUN; n++) {
    const eventId = await step.do(`next-${n}`, RETRY, () => quiet(null, `next-${n}`, () => nextOrEnd(channel, igId)))
    if (!eventId) return report('drained')
    try {
      const outcome = await step.do(`send-${n}`, ONCE, () => quiet(eventId, `send-${n}`, () => send(channel, eventId, Date.now(), true)))
      await step.do(`record-${n}`, RECORD, () => quiet(eventId, `record-${n}`, () => record(channel, eventId, outcome)))
      ended[outcome.state]++
      limited = outcome.state === 'waiting'
    } catch {
      ended.broken++
      // Logged by quiet(). One that breaks before the call can't hold up the rest; after it, the sweep settles it.
      await step.do(`aside-${n}`, RETRY, () => quiet(eventId, `aside-${n}`, async () => void (await setAside(channel, eventId, Date.now() + 10 * 60_000))))
      continue
    }
    if (limited) break
  }
  report(limited ? 'limited' : 'run_full')
  await step.do('queue', RETRY, () => quiet(null, 'queue', () => startQueue(channel, igId, at)))
}

/** The next send, or null when the run may end. A send that joins while this run still looks active starts nothing. So the
 *  lane gets a new time first: one that joins later starts a run under it, and the second look finds one that joined
 *  before. */
async function nextOrEnd(channel: Channel, igId: string) {
  const next = await nextInLine(channel, igId, Date.now())
  if (next) return next.id
  await holdLane(channel, igId, Date.now())
  return (await nextInLine(channel, igId, Date.now()))?.id ?? null
}

/** Runs a step's work; a D1 error can carry its query's parameters (comment text), so it is replaced before it's recorded,
 *  and logged by its codes alone. */
async function quiet<T>(eventId: string | null, step: string, work: () => Promise<T>) {
  try {
    return await work()
  } catch (error) {
    log('error', 'Auto-reply step failed', { ...(eventId ? { reply_event_id: eventId } : {}), step, ...errorCode(error) })
    // Not as its cause: the Workflow would record the comment text.
    throw standIn(new Error('Reply could not be recorded.'), error)
  }
}

export const startReplyJob = (eventId: string) => startOnce(env.REPLY, eventId, { eventId })
export const linkInstanceId = (eventId: string) => `${eventId}-link`
export const startLinkJob = (eventId: string) => startOnce(env.REPLY, linkInstanceId(eventId), { eventId, action: 'link' as const })

/** Where an instance stands: `null` when it never started. */
export async function instanceState(id: string) {
  try {
    const { status } = await (await env.REPLY.get(id)).status()
    return status === 'errored' || status === 'terminated' || status === 'complete' ? 'over' : 'active'
  } catch (error) {
    if (/not.?found/i.test(String(error))) return null
    throw error
  }
}

const queueInstanceId = (channel: Channel, igId: string, at: number) => `queue-${channel}-${igId}-${at}`

/** Makes sure a queue run is there for when the lane opens: its id is that time, so a second start is a no-op. An open lane
 *  whose run is over needs a new time. `ending`: the run that asks, still active but about to end. */
export async function startQueue(channel: Channel, igId: string, ending?: number) {
  let at = await holdLane(channel, igId, 0)
  if (at === ending || (at <= Date.now() && (await instanceState(queueInstanceId(channel, igId, at))) === 'over')) at = await renewLane(channel, igId, at)
  await startOnce(env.REPLY, queueInstanceId(channel, igId, at), { action: 'queue' as const, channel, igId, at })
}
