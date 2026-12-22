import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { SendOutcome, Waiting } from './send'

const answers: (SendOutcome | Waiting)[] = []
const sendPublicReply = vi.fn(async () => answers.shift()!)
const recorded: string[] = []
vi.mock('./send', () => ({
  sendPublicReply,
  recordPublicReply: async (_: string, outcome: SendOutcome) => void recorded.push(outcome.state),
  sendPrivateReply: async () => ({ state: 'skipped' }),
  recordPrivateReply: async () => undefined,
}))
const { ReplyWorkflow } = await import('./workflow')

const labels: string[] = []
const step = {
  do: async (label: string, _: unknown, work: () => unknown) => {
    labels.push(label)
    return work()
  },
  sleepUntil: async (label: string) => void labels.push(label),
}
const run = () => new (ReplyWorkflow as unknown as new () => InstanceType<typeof ReplyWorkflow>)().run({ payload: { eventId: 'e1' } } as never, step as never)

beforeEach(() => {
  answers.length = labels.length = recorded.length = 0
  sendPublicReply.mockClear()
})
afterEach(() => vi.restoreAllMocks())

it("tries again after a wait, counting only Instagram's refusals as attempts, and stops at the first answer that isn't one", async () => {
  const until = Date.now() + 1000
  answers.push(
    { state: 'waiting', until, code: 'waiting_limit' },
    { state: 'waiting', until, code: 'waiting_provider_limit', claimed: true },
    { state: 'uncertain', code: 'uncertain' },
    { state: 'sent', messageId: 'never' },
  )
  await run()
  expect(sendPublicReply.mock.calls).toEqual([['e1', 0], ['e1', 0], ['e1', 1]])
  expect(recorded).toEqual(['waiting', 'waiting', 'uncertain'])
  // The names running instances already use.
  expect(labels.slice(0, 5)).toEqual(['public-reply', 'record-public-reply', 'public-reply-wait', 'public-reply-1', 'record-public-reply-1'])
})

it('logs a step that broke by its codes, and keeps the comment out of the log and the Workflow', async () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  sendPublicReply.mockRejectedValueOnce(new Error('params: my comment', { cause: new Error('D1_ERROR: gone') }))
  await expect(run()).rejects.toThrow('Reply could not be recorded.')
  expect(logged.mock.calls).toEqual([[{ message: 'Auto-reply step failed', reply_event_id: 'e1', step: 'public-reply', error_name: 'Error', error_code: 'D1_ERROR' }]])
})
