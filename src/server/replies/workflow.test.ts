import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { SendOutcome, Waiting } from './send'

const answers: (SendOutcome | Waiting)[] = []
const send = vi.fn<(channel: string, eventId: string) => Promise<SendOutcome | Waiting>>(async () => answers.shift() ?? { state: 'skipped' })
const recorded: string[] = []
vi.mock('./send', () => ({ send, record: async (_: string, __: string, outcome: SendOutcome) => void recorded.push(outcome.state), accountOf: async () => undefined, setAside: vi.fn() }))
vi.mock('./limits', () => ({}))
const { ReplyWorkflow } = await import('./workflow')

const labels: string[] = []
/** What earlier runs of the instance recorded, by step name. */
const cached = new Map<string, unknown>()
const step = {
  do: async (label: string, _: unknown, work: () => unknown) => {
    labels.push(label)
    return cached.has(label) ? cached.get(label) : work()
  },
  sleepUntil: async (label: string) => void labels.push(label),
}
const run = () => new (ReplyWorkflow as unknown as new () => InstanceType<typeof ReplyWorkflow>)().run({ payload: { eventId: 'e1' } } as never, step as never)

beforeEach(() => {
  answers.length = labels.length = recorded.length = 0
  cached.clear()
  send.mockClear()
})
afterEach(() => vi.restoreAllMocks())

it('leaves a send that waits to the queue and goes on to the message', async () => {
  answers.push({ state: 'waiting', until: 1, code: 'waiting_limit' }, { state: 'sent', messageId: 'm' })
  await run()
  expect(send.mock.calls).toEqual([['reply', 'e1'], ['dm', 'e1']])
  expect(recorded).toEqual(['waiting', 'sent'])
  expect(labels).toEqual(['public-reply', 'record-public-reply', 'queue-public-reply', 'private-reply', 'record-private-reply'])
})

it('an instance asleep since before the queue wakes, sends nothing and leaves its message to the queue', async () => {
  // The step names and the wait that version recorded.
  cached.set('public-reply', { state: 'sent', messageId: 'm' }).set('record-public-reply', undefined)
  cached.set('private-reply', { state: 'waiting', until: 1, code: 'waiting_limit' }).set('record-private-reply', undefined)
  await run()
  expect(send).not.toHaveBeenCalled()
  expect(labels.at(-1)).toBe('queue-private-reply')
})

it('logs a step that broke by its codes, and keeps the comment out of the log and the Workflow', async () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  send.mockRejectedValueOnce(new Error('params: my comment', { cause: new Error('D1_ERROR: gone') }))
  await expect(run()).rejects.toThrow('Reply could not be recorded.')
  expect(logged.mock.calls).toEqual([[{ message: 'Auto-reply step failed', reply_event_id: 'e1', step: 'public-reply', error_name: 'Error', error_code: 'D1_ERROR' }]])
})
