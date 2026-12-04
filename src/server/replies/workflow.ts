// ReplyWorkflow: what one matched comment gets (src/server/replies/send.ts). Its instance id is the reply_event id, so a
// second start of the same event is a no-op.
import { env, WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers'
import { RETRY, startOnce } from '#/server/workflows'
import { recordPrivateReply, recordPublicReply, sendPrivateReply, sendPublicReply } from './send'

export type ReplyParams = { eventId: string }

// The send moves to `calling` before the call that may post; a retry would send twice.
const ONCE = { retries: { limit: 0, delay: '1 second' } } as const

export class ReplyWorkflow extends WorkflowEntrypoint<Env, ReplyParams> {
  async run(event: WorkflowEvent<ReplyParams>, step: WorkflowStep) {
    const { eventId } = event.payload
    // The call that may post runs once; writing its outcome is idempotent and retried.
    const outcome = await step.do('public-reply', ONCE, () => quiet(() => sendPublicReply(eventId)))
    await step.do('record-public-reply', RETRY, () => quiet(() => recordPublicReply(eventId, outcome)))
    const message = await step.do('private-reply', ONCE, () => quiet(() => sendPrivateReply(eventId)))
    await step.do('record-private-reply', RETRY, () => quiet(() => recordPrivateReply(eventId, message)))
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
