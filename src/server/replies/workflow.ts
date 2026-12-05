// ReplyWorkflow: what one matched comment gets (src/server/replies/send.ts). Its instance id is the reply_event id, so a
// second start of the same event is a no-op. Ask first's link runs as its own instance, `{event}-link`, started by the tap.
import { env, WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers'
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
      await sendUntilDone(step, 'link-message', (attempt) => sendLinkMessage(eventId, attempt), (o) => recordLinkMessage(eventId, o))
      return
    }
    await sendUntilDone(step, 'public-reply', (attempt) => sendPublicReply(eventId, attempt), (o) => recordPublicReply(eventId, o))
    await sendUntilDone(step, 'private-reply', (attempt) => sendPrivateReply(eventId, attempt), (o) => recordPrivateReply(eventId, o))
  }
}

/**
 * One send: the call that may post runs once per step and its outcome is recorded in a retried step. A wait (an hourly
 * cap, Instagram's rate limit) sleeps the instance until then and tries again under the next step names; the send
 * checks the rule, the connection and its window again each time. The first step keeps its plain name.
 */
async function sendUntilDone(
  step: WorkflowStep,
  name: string,
  sendOnce: (attempt: number) => Promise<SendOutcome | Waiting>,
  recordOnce: (outcome: SendOutcome | Waiting) => Promise<void>,
) {
  for (let attempt = 0; ; attempt++) {
    const label = attempt === 0 ? name : `${name}-${attempt}`
    const outcome = await step.do(label, ONCE, () => quiet(() => sendOnce(attempt)))
    await step.do(`record-${label}`, RETRY, () => quiet(() => recordOnce(outcome)))
    if (outcome.state !== 'waiting') return
    await step.sleepUntil(`${label}-wait`, new Date(outcome.until))
  }
}

/** Runs a step's work; a D1 error can carry its query's parameters (comment text), so it is replaced before it's recorded. */
async function quiet<T>(work: () => Promise<T>) {
  try {
    return await work()
  } catch {
    throw new Error('Reply could not be recorded.')
  }
}

export const startReplyJob = (eventId: string) => startOnce(env.REPLY, eventId, { eventId })
export const linkInstanceId = (eventId: string) => `${eventId}-link`
export const startLinkJob = (eventId: string) => startOnce(env.REPLY, linkInstanceId(eventId), { eventId, action: 'link' as const })
