// ReplyWorkflow: what one matched comment gets (src/server/replies/send.ts). Its instance id is the reply_event id, so a
// second start of the same event is a no-op. Ask first's link runs as its own instance, `{event}-link`, started by the tap.
import { env, WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers'
import { errorCode, log } from '#/server/log'
import { standIn } from '#/server/posthog'
import { RETRY, startOnce } from '#/server/workflows'
import {
  recordLinkMessage,
  recordPrivateReply,
  recordPublicReply,
  sendLinkMessage,
  sendPrivateReply,
  sendPublicReply,
  type SendOutcome,
  type Waiting,
} from './send'

export type ReplyParams = { eventId: string; action?: 'link' }

// The send moves to `calling` before the call that may post; a retry would send twice.
const ONCE = { retries: { limit: 0, delay: '1 second' } } as const

export class ReplyWorkflow extends WorkflowEntrypoint<Env, ReplyParams> {
  async run(event: WorkflowEvent<ReplyParams>, step: WorkflowStep) {
    const { eventId, action } = event.payload
    if (action === 'link') {
      await sendUntilDone(step, eventId, 'link-message', (attempt) => sendLinkMessage(eventId, attempt), (o) => recordLinkMessage(eventId, o))
      return
    }
    await sendUntilDone(step, eventId, 'public-reply', (attempt) => sendPublicReply(eventId, attempt), (o) => recordPublicReply(eventId, o))
    await sendUntilDone(step, eventId, 'private-reply', (attempt) => sendPrivateReply(eventId, attempt), (o) => recordPrivateReply(eventId, o))
  }
}

/**
 * One send: the call that may post runs once per step and its outcome is recorded in a retried step. A wait (an hourly
 * cap, Instagram's rate limit) sleeps the instance until then and tries again under the next step names; the send
 * checks the rule, the connection and its window again each time. The first step keeps its plain name.
 */
async function sendUntilDone(
  step: WorkflowStep,
  eventId: string,
  name: string,
  sendOnce: (attempt: number) => Promise<SendOutcome | Waiting>,
  recordOnce: (outcome: SendOutcome | Waiting) => Promise<void>,
) {
  // `attempt` counts Instagram's rate limits alone, for the backoff and its cap; glendy's own hourly cap also loops.
  for (let run = 0, attempt = 0; ; run++) {
    const label = run === 0 ? name : `${name}-${run}`
    const outcome = await step.do(label, ONCE, () => quiet(eventId, label, () => sendOnce(attempt)))
    await step.do(`record-${label}`, RETRY, () => quiet(eventId, `record-${label}`, () => recordOnce(outcome)))
    if (outcome.state !== 'waiting') return
    if (outcome.claimed) attempt++
    await step.sleepUntil(`${label}-wait`, new Date(outcome.until))
  }
}

/** Runs a step's work; a D1 error can carry its query's parameters (comment text), so it is replaced before it's recorded,
 *  and logged by its codes alone. */
async function quiet<T>(eventId: string, step: string, work: () => Promise<T>) {
  try {
    return await work()
  } catch (error) {
    log('error', 'Auto-reply step failed', { reply_event_id: eventId, step, ...errorCode(error) })
    // Not as its cause: the Workflow would record the comment text.
    throw standIn(new Error('Reply could not be recorded.'), error)
  }
}

export const startReplyJob = (eventId: string) => startOnce(env.REPLY, eventId, { eventId })
export const linkInstanceId = (eventId: string) => `${eventId}-link`
export const startLinkJob = (eventId: string) => startOnce(env.REPLY, linkInstanceId(eventId), { eventId, action: 'link' as const })
