// The queue behind Instagram's limits, on the real send, record, Workflow and sweep code: SQLite for D1, a small engine
// for the Workflows binding on a clock the test moves, and an Instagram that keeps a rolling hour.
import { env } from 'cloudflare:workers'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { PlatformError } from '#/server/social/types'
import { applyMigrations, migratedDb, migratedDrizzle } from '#/server/db/test-db'

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

const h = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return h.current.db
  },
}))
/** What reached Error Tracking, by name; a platform's refusal never does. */
const problems = vi.hoisted(() => [] as string[])
vi.mock('#/server/posthog', async (original) => ({
  ...(await original<object>()),
  captureUserEvent: () => undefined,
  captureProblem: (name: string) => void problems.push(name),
  captureServerException: (error: Error) => void (error instanceof PlatformError || problems.push(error.name)),
}))
const logs = vi.hoisted(() => [] as Record<string, unknown>[])
vi.mock('#/server/log', async (original) => ({
  ...(await original<object>()),
  log: (level: string, message: string, fields: object) => void logs.push({ level, message, ...fields }),
}))
vi.mock('./postback', () => ({ signReplyPostback: async () => 'payload' }))
/** Makes the next read of the token fail, as D1 can. */
let tokenFails = false
vi.mock('#/server/social/tokens', () => ({
  connectionGrant: async () => {
    if (!tokenFails) return { accessToken: 't', issuedAt: 1 }
    tokenFails = false
    throw new Error('D1_ERROR')
  },
  markTokenDead: vi.fn(),
}))

/** Every call Instagram got, in order, and what it answered. */
type Call = { kind: 'reply' | 'dm' | 'link'; igId: string; to: string; at: number; ok: boolean }
let calls: Call[]
/** What Instagram answers a call; undefined lets it through. */
let answer: (call: Omit<Call, 'ok'>) => Error | undefined
const rateLimited = () => new PlatformError('rate_limited', { code: 613, httpStatus: 400 })
/** Runs once, when a queue run has found nothing left and is about to end. */
let ending: (() => Promise<void>) | undefined
async function instagram(kind: Call['kind'], igId: string, to: string) {
  const call = { kind, igId, to, at: Date.now() }
  const error = answer(call)
  calls.push({ ...call, ok: !error })
  if (error) throw error
  return `m${calls.length}`
}
vi.mock('#/server/social/meta', async (original) => ({
  ...(await original<object>()),
  metaReplyToComment: (_: string, to: string) => instagram('reply', '', to),
  metaPrivateReply: async (_: string, igId: string, to: string) => ({ messageId: await instagram('dm', igId, to) }),
  metaPrivateButtonReply: async (_: string, igId: string, to: string) => ({ messageId: await instagram('dm', igId, to) }),
  metaLinkMessage: (_: string, igId: string, to: string) => instagram('link', igId, to),
}))

const { ReplyWorkflow, startReplyJob, startLinkJob, startQueue } = await import('./workflow')
const { recoverReplies } = await import('./recover')
const { holdLane, renewLane } = await import('./limits')

/** Instances run at once until they sleep; `advance` moves the clock and wakes them in order. */
const instances = new Map<string, { status: string }>()
let sleepers: { at: number; wake: () => void }[]
let running: Set<Promise<void>>
/** Drops the next instance whose id starts with this, as a lost start does. */
let lose: string | undefined
function start(id: string, payload: unknown) {
  if (instances.has(id)) throw new Error('instance.already_exists')
  if (lose && id.startsWith(lose)) {
    lose = undefined
    return
  }
  const instance = { status: 'running' }
  instances.set(id, instance)
  const step = {
    do: async (name: string, config: { retries: { limit: number } }, work: () => Promise<unknown>) => {
      for (let tries = 0; ; tries++) {
        try {
          const result = await work()
          vi.setSystemTime(Date.now() + 1)
          if (name.startsWith('next-') && result === null) {
            const late = ending
            ending = undefined
            await late?.()
          }
          return result
        } catch (error) {
          if (tries >= config.retries.limit) throw error
        }
      }
    },
    sleepUntil: (_: string, at: Date) => new Promise<void>((wake) => sleepers.push({ at: at.getTime(), wake })),
  }
  const run = new (ReplyWorkflow as unknown as new () => InstanceType<typeof ReplyWorkflow>)()
    .run({ payload } as never, step as never)
    .then(
      () => void (instance.status = 'complete'),
      () => void (instance.status = 'errored'),
    )
    .finally(() => running.delete(run))
  running.add(run)
}
/** Until every instance has ended or sleeps. */
async function idle() {
  while (running.size > sleepers.length) await new Promise((r) => setImmediate(r))
}
async function advance(ms: number) {
  const end = Date.now() + ms
  for (;;) {
    await idle()
    const next = sleepers.filter((s) => s.at <= end).sort((a, b) => a.at - b.at)[0]
    if (!next) break
    sleepers.splice(sleepers.indexOf(next), 1)
    vi.setSystemTime(Math.max(Date.now(), next.at))
    next.wake()
    await new Promise((r) => setImmediate(r))
  }
  vi.setSystemTime(Math.max(Date.now(), end))
}

const run = (sql: string) => h.current.sqlite.exec(sql)
const rows = <T = Record<string, unknown>>(sql: string) => h.current.sqlite.prepare(sql).all() as T[]
/** Comments numbered from `from`, a millisecond apart, each starting its Workflow as the webhook does. */
async function comment(from: number, to = from, account = 1, reply: 'none' | 'skipped' = 'skipped') {
  for (let n = from; n <= to; n++) {
    vi.setSystemTime(Date.now() + 1)
    const id = `a${account}-${String(n).padStart(4, '0')}`
    run(`INSERT INTO reply_event (id, brand_id, connection_id, rule_id, comment_id, media_id, commenter_id, comment_text, received_at, reply_state, dm_state)
      VALUES ('${id}', 'b1', 'c${account}', 'r${account}', '${id}', 'm', 'p${n}', 'link', ${Date.now()}, '${reply}', 'none')`)
    await startReplyJob(id)
  }
}
const sent = (kind: Call['kind'] = 'dm', igId?: string) => calls.filter((c) => c.ok && c.kind === kind && (!igId || c.igId === igId))
const numbers = (list: Call[]) => list.map((c) => Number(c.to.slice(3)))
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i)
const onceEach = () => expect(new Set(calls.filter((c) => c.ok).map((c) => `${c.kind} ${c.to}`)).size).toBe(calls.filter((c) => c.ok).length)
const peak = (list: Call[]) => Math.max(...list.map((c) => list.filter((x) => x.at > c.at - HOUR && x.at <= c.at).length))

beforeEach(() => {
  // 40 minutes past the hour, so an hour from here spans two clock hours.
  vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 11, 22, 1, 40) })
  calls = []
  logs.length = problems.length = 0
  sleepers = []
  running = new Set()
  instances.clear()
  lose = undefined
  ending = undefined
  // Meta's limit, over a rolling hour.
  answer = (call) => (call.kind === 'dm' && sent('dm', call.igId).filter((c) => c.at > call.at - HOUR).length >= 750 ? rateLimited() : undefined)
  Object.assign(env, {
    COMMENT_AUTO_REPLY_ENABLED: 'true',
    BILLING_ENABLED: 'false',
    REPLY: {
      create: async ({ id, params }: { id: string; params: unknown }) => start(id, params),
      get: async (id: string) => {
        const instance = instances.get(id)
        if (!instance) throw new Error('instance.not_found')
        return { status: async () => instance }
      },
    },
  })
  h.current = migratedDrizzle()
  run(`INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co');
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana')`)
  for (const n of [1, 2]) {
    run(`INSERT INTO social_account (id, platform, platform_account_id) VALUES ('a${n}', 'instagram', '${n}');
      INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at)
        VALUES ('c${n}', 'b1', 'a${n}', 'instagram', 'active', 'instagram_basic instagram_manage_insights instagram_manage_comments instagram_manage_messages', 'u1', 0);
      INSERT INTO reply_rule (id, brand_id, connection_id, target, trigger, dm_mode, dm_text, dm_button_label, link_url, link_dm_text, link_button_label, watermark, status, created_by_user_id)
        VALUES ('r${n}', 'b1', 'c${n}', 'all_posts', 'any_comment', 'button', 'Want it?', 'Send it', 'https://x.co/a', 'Here', 'Open', 0, 'active', 'u1')`)
  }
})
afterEach(() => vi.useRealTimers())
/** Uses up all but `room` of the account's hour, right now. */
const fill = (room: number, account = 1) =>
  run(`INSERT INTO reply_rate (key, window_start, count) VALUES ('private:${account}', ${Math.floor(Date.now() / MIN) * MIN}, ${750 - room})`)

it('sends 750 at once, then the rest an hour later, oldest first and ahead of new comments, never passing 750 in a rolling hour', async () => {
  await comment(1, 780)
  // The last few before the limit go out seconds later, in line, so none jumps an older one still on its way.
  await advance(10_000)
  expect(numbers(sent()).sort((a, b) => a - b)).toEqual(range(1, 750))
  await advance(30 * MIN)
  // The clock hour turned: a new hour is not new room.
  await comment(781, 785)
  await advance(29 * MIN)
  expect(sent()).toHaveLength(750)
  await advance(5 * MIN)
  expect(numbers(sent().slice(750))).toEqual(range(751, 785))
  expect(peak(sent())).toBe(750)
  expect(calls.every((c) => c.ok)).toBe(true)
  // Nobody waits any more, so a new comment goes out by itself.
  await comment(786)
  await idle()
  expect(numbers(sent()).at(-1)).toBe(786)
  onceEach()
}, 60_000)

it('keeps accounts apart, and sends the link to someone who tapped while messages wait', async () => {
  await comment(1)
  await idle()
  run(`DELETE FROM reply_rate`)
  fill(0)
  await comment(2, 5)
  await comment(1, 3, 2)
  run(`UPDATE reply_event SET tapped_at = ${Date.now()}, postback_sender_id = 'p-1' WHERE id = 'a1-0001'`)
  await startLinkJob('a1-0001')
  await idle()
  expect(numbers(sent('dm', '1'))).toEqual([1])
  expect(numbers(sent('dm', '2')).sort()).toEqual([1, 2, 3])
  expect(sent('link')).toHaveLength(1)
  expect(rows(`SELECT key, sum(count) AS n FROM reply_rate WHERE key LIKE '%:1' GROUP BY key`)).toEqual([
    { key: 'link:1', n: 1 },
    { key: 'private:1', n: 750 },
  ])
})

it('sends a public reply past 300 an hour, and a public limit never holds up the message', async () => {
  run(`UPDATE reply_rule SET public_replies = '["Sent!"]'; INSERT INTO reply_rate (key, window_start, count) VALUES ('public:1', ${Math.floor(Date.now() / MIN) * MIN}, 5000)`)
  await comment(1, 1, 1, 'none')
  await idle()
  expect(calls.map((c) => c.kind)).toEqual(['reply', 'dm'])
  answer = (call) => (call.kind === 'reply' ? rateLimited() : undefined)
  await comment(2, 2, 1, 'none')
  await idle()
  expect(calls.slice(2).map((c) => `${c.kind} ${c.ok}`)).toEqual(['reply false', 'dm true'])
  answer = () => undefined
  await advance(3 * MIN)
  expect(sent('reply')).toHaveLength(2)
  onceEach()
})

it("closes the lane when Instagram refuses in the middle of a backlog, tries one send at a time, and then goes on in order", async () => {
  fill(0)
  await comment(1, 10)
  let down = true
  answer = (call) => (down && numbers(sent()).length >= 4 && call.kind === 'dm' ? rateLimited() : undefined)
  await advance(62 * MIN)
  expect(numbers(sent())).toEqual([1, 2, 3, 4])
  await comment(11, 12)
  // 2, 4, 8, then every 15 minutes: one call each, not one per waiting send.
  await advance(HOUR)
  const tries = calls.filter((c) => !c.ok)
  expect(tries.map((c) => Math.round((c.at - tries[0].at) / MIN))).toEqual([0, 2, 6, 14, 29, 44, 59])
  down = false
  await advance(20 * MIN)
  // 5 to 9 each stepped aside after a refused try, and 10 found the line open. They follow what was waiting.
  await advance(10 * MIN)
  await recoverReplies()
  await advance(MIN)
  expect(numbers(sent())).toEqual([1, 2, 3, 4, 10, 11, 12, 5, 6, 7, 8, 9])
  onceEach()
})

it('keeps the public reply and the message of one comment in lines of their own', async () => {
  run(`UPDATE reply_rule SET public_replies = '["Sent!"]'`)
  answer = (call) => (call.kind === 'reply' && call.to === 'a1-0001' ? rateLimited() : undefined)
  // The message lane opens in ten minutes, while the first comment's public reply is stepping aside.
  run(`INSERT INTO reply_rate (key, window_start, count) VALUES ('private:1', ${Math.floor(Date.now() / MIN) * MIN - 51 * MIN}, 750)`)
  await comment(1, 1, 1, 'none')
  await idle()
  await comment(2, 3, 1, 'none')
  await advance(12 * MIN)
  expect(rows(`SELECT id FROM reply_event WHERE reply_wait_until > ${Date.now()}`)).toEqual([{ id: 'a1-0001' }])
  expect(numbers(sent('dm'))).toEqual([1, 2, 3])
  onceEach()
})

it('sends one that joins the line just as its queue run ends', async () => {
  fill(0)
  await comment(1, 2)
  ending = async () => {
    run(`INSERT INTO reply_event (id, brand_id, connection_id, rule_id, comment_id, media_id, commenter_id, comment_text, received_at, reply_state, dm_state, dm_failure_code)
      VALUES ('a1-0003', 'b1', 'c1', 'r1', 'a1-0003', 'm', 'p3', 'link', ${Date.now()}, 'skipped', 'none', 'waiting_limit')`)
    await startQueue('dm', '1')
  }
  await advance(62 * MIN)
  expect(numbers(sent())).toEqual([1, 2, 3])
})

it('goes on past a send that fails, one that may have gone out, and one Instagram keeps refusing', async () => {
  fill(0)
  await comment(1, 8)
  answer = ({ to }) =>
    to === 'a1-0001' ? new PlatformError('bad_response', { code: 100, httpStatus: 400 })
    : to === 'a1-0002' ? new PlatformError('transient', {})
    : to === 'a1-0003' ? rateLimited()
    : undefined
  await advance(3 * HOUR)
  expect(rows(`SELECT id, dm_state AS dm FROM reply_event WHERE id <= 'a1-0003'`)).toEqual([
    { id: 'a1-0001', dm: 'failed' },
    { id: 'a1-0002', dm: 'uncertain' },
    { id: 'a1-0003', dm: 'none' },
  ])
  expect(numbers(sent())).toEqual([4, 5, 6, 7, 8])
  // Never dropped: once Instagram takes it, the sweep's next run finds it.
  answer = () => undefined
  await recoverReplies()
  await advance(HOUR)
  expect(numbers(sent())).toEqual([4, 5, 6, 7, 8, 3])
  expect(calls.filter((c) => c.to === 'a1-0002')).toHaveLength(1)
  onceEach()
})

it.each(['dm', 'link'] as const)('sends 197 others within two hours while Instagram keeps refusing the three %s sends at the front', async (kind) => {
  fill(kind === 'dm' ? 0 : 750)
  await comment(1, 200)
  await idle()
  answer = (call) => (call.kind === kind && call.to <= 'a1-0003' ? rateLimited() : undefined)
  if (kind === 'link') {
    run(`UPDATE reply_event SET tapped_at = received_at + 1000, postback_sender_id = id`)
    for (const n of range(1, 200)) await startLinkJob(`a1-${String(n).padStart(4, '0')}`)
  }
  const sweep = async (ms: number) => {
    for (const end = Date.now() + ms; Date.now() < end; ) {
      await advance(5 * MIN)
      await recoverReplies()
    }
  }
  await sweep(kind === 'dm' ? 3 * HOUR : 2 * HOUR)
  expect(numbers(sent(kind)).sort((a, b) => a - b)).toEqual(range(4, 200))
  // A few tries an hour, not a loop.
  expect(calls.filter((c) => !c.ok).length).toBeLessThan(30)
  answer = () => undefined
  await sweep(HOUR)
  expect(numbers(sent(kind)).sort((a, b) => a - b)).toEqual(range(1, 200))
  onceEach()
}, 60_000)

it('gives two arrivals that find the last run over the same time, so they start one run', async () => {
  const over = await holdLane('dm', '1', Date.now())
  const first = await renewLane('dm', '1', over)
  vi.setSystemTime(Date.now() + 5)
  expect(await renewLane('dm', '1', over)).toBe(first)
})

it('leaves a waiting send in its place when its comment is started again', async () => {
  fill(0)
  await comment(1, 2)
  await idle()
  run(`DELETE FROM reply_rate; UPDATE reply_lane SET retry_at = ${Date.now()}`)
  start('a1-0002-r1', { eventId: 'a1-0002' })
  await advance(MIN)
  expect(numbers(sent())).toEqual([1, 2])
})

it('lets the next one go before one that Instagram keeps refusing close to its deadline', async () => {
  answer = () => rateLimited()
  await comment(1, 2)
  await idle()
  // 17 and 20 minutes are left.
  run(`UPDATE reply_event SET received_at = ${Date.now() - 7 * DAY} + CASE id WHEN 'a1-0001' THEN ${17 * MIN} ELSE ${20 * MIN} END`)
  answer = ({ to }) => (to === 'a1-0001' && !sent().length ? rateLimited() : undefined)
  await advance(16 * MIN)
  // And it still gets a last try.
  expect(numbers(sent())).toEqual([2, 1])
})

it('keeps a send whose token could not be read', async () => {
  fill(0)
  await comment(1)
  await idle()
  tokenFails = true
  await advance(75 * MIN)
  await recoverReplies()
  await advance(MIN)
  expect(numbers(sent())).toEqual([1])
})

it('migrates: old counts last a full hour, and a message held behind its public reply joins the queue', () => {
  const { db, pending } = migratedDb({ before: '0082' })
  db.exec(`PRAGMA foreign_keys = OFF;
    INSERT INTO reply_rate (key, window_start, count) VALUES ('private:1', 0, 150);
    INSERT INTO reply_event (id, brand_id, connection_id, rule_id, comment_id, media_id, commenter_id, comment_text, received_at, reply_state, failure_code, dm_state)
      VALUES ('held', 'b', 'c', 'r', '1', 'm', 'p', 'x', 1, 'none', 'waiting_limit', 'none'), ('new', 'b', 'c', 'r', '2', 'm', 'p2', 'x', 1, 'none', NULL, 'none')`)
  applyMigrations(db, pending)
  expect(db.prepare(`SELECT window_start AS at FROM reply_rate`).all()).toEqual([{ at: 59 * MIN }])
  expect(db.prepare(`SELECT id, dm_failure_code AS code FROM reply_event ORDER BY id`).all()).toEqual([
    { id: 'held', code: 'waiting_limit' },
    { id: 'new', code: null },
  ])
})

it('takes a send whose attempt breaks before the call out of the way', async () => {
  fill(0)
  await comment(1, 3)
  run(`CREATE TRIGGER broken BEFORE UPDATE ON reply_event WHEN NEW.dm_state = 'calling' AND NEW.id = 'a1-0001' BEGIN SELECT RAISE(ABORT, 'broken'); END`)
  await advance(62 * MIN)
  expect(numbers(sent())).toEqual([2, 3])
  run(`DROP TRIGGER broken`)
  await advance(10 * MIN)
  await recoverReplies()
  await advance(MIN)
  expect(numbers(sent())).toEqual([2, 3, 1])
})

it('keeps a message in line for days and drops it only when its window closes: 7 days for a message, 24 hours for a link', async () => {
  const from = Date.now()
  answer = () => rateLimited()
  await comment(1)
  await advance(HOUR)
  run(`UPDATE reply_event SET received_at = received_at - ${6 * DAY - HOUR} WHERE id = 'a1-0001'`)
  await comment(2, 3)
  run(`UPDATE reply_event SET dm_state = 'sent', link_state = 'none', tapped_at = ${Date.now()}, postback_sender_id = 'p-' || id WHERE id = 'a1-0003'`)
  await startLinkJob('a1-0003')
  await advance(from + 23 * HOUR - Date.now())
  expect(rows(`SELECT dm_state AS dm, link_state AS link FROM reply_event ORDER BY id`)).toEqual([
    { dm: 'none', link: null },
    { dm: 'none', link: null },
    { dm: 'sent', link: 'none' },
  ])
  const late = calls.length
  await advance(3 * HOUR)
  await recoverReplies()
  await advance(HOUR)
  expect(rows(`SELECT dm_state AS dm, dm_failure_code AS code, link_state AS link, link_failure_code AS linkCode FROM reply_event ORDER BY id`)).toEqual([
    { dm: 'failed', code: 'window_closed', link: null, linkCode: null },
    { dm: 'none', code: 'waiting_provider_limit', link: null, linkCode: null },
    { dm: 'sent', code: null, link: 'failed', linkCode: 'window_closed' },
  ])
  expect(calls.slice(late).filter((c) => c.kind === 'link').every((c) => c.at < from + 25 * HOUR)).toBe(true)
  answer = () => undefined
  await advance(2 * HOUR)
  await recoverReplies()
  await advance(MIN)
  expect(numbers(sent())).toEqual([2])
}, 60_000)

it('checks the rule and the connection again when a waiting send is due', async () => {
  fill(0)
  await comment(1, 2)
  await comment(1, 1, 2)
  await idle()
  run(`UPDATE reply_rule SET status = 'paused' WHERE id = 'r1'`)
  await advance(62 * MIN)
  expect(rows(`SELECT dm_state AS dm, dm_failure_code AS code FROM reply_event WHERE connection_id = 'c1'`)).toEqual([
    { dm: 'failed', code: 'access_ended' },
    { dm: 'failed', code: 'access_ended' },
  ])
  expect(sent('dm', '1')).toEqual([])
})

it('sends once each when queue runs overlap, one is lost, and the sweep starts another', async () => {
  fill(0)
  lose = 'queue-dm'
  await comment(1, 6)
  await idle()
  // Two more runs on the same lane, as a lost start and an overlapping sweep can leave.
  const at = Date.now() + 61 * MIN
  start('queue-dm-1-extra', { action: 'queue', channel: 'dm', igId: '1', at })
  start('queue-dm-1-extra2', { action: 'queue', channel: 'dm', igId: '1', at })
  await Promise.all([advance(62 * MIN), recoverReplies()])
  await advance(5 * MIN)
  await recoverReplies()
  await advance(MIN)
  expect(numbers(sent()).sort()).toEqual([1, 2, 3, 4, 5, 6])
  onceEach()
})

it('revives a queue whose run never started, at the next sweep', async () => {
  fill(0)
  await comment(1, 2)
  await idle()
  sleepers = []
  running.clear()
  for (const [id, instance] of instances) if (id.startsWith('queue-')) instance.status = 'errored'
  await advance(64 * MIN)
  expect(sent()).toEqual([])
  await recoverReplies()
  await advance(MIN)
  expect(numbers(sent())).toEqual([1, 2])
})

const logged = (message: string) => logs.filter((l) => l.message === message)

it('logs how long each line is, how each queue run ended and how long each person waited', async () => {
  fill(0)
  await comment(1, 3)
  await idle()
  await recoverReplies()
  expect(logged('Auto-reply line')).toEqual([
    { level: 'info', message: 'Auto-reply line', channel: 'private_message', account_id: '1', waiting: 3, oldest_waited_ms: expect.any(Number), refusals: 0, opens_at: expect.any(String), stuck: false },
  ])
  let refuse = true
  answer = () => (refuse ? rateLimited() : undefined)
  await advance(62 * MIN)
  expect(logged('Auto-reply queue run ended')[0]).toMatchObject({ channel: 'private_message', account_id: '1', outcome: 'limited', waiting: 1, sent: 0 })
  expect(logged('Auto-reply retrying')[0]).toMatchObject({ refusals: 1, steps_aside: false, queued: true })
  refuse = false
  await advance(20 * MIN)
  expect(logged('Auto-reply queue run ended').at(-1)).toMatchObject({ outcome: 'drained', sent: 3, failed: 0 })
  const waits = logged('Auto-reply sent').map((l) => l.waited_ms as number)
  expect(waits).toHaveLength(3)
  expect(Math.min(...waits)).toBeGreaterThan(HOUR)
  // Waiting and being refused are the queue at work, not errors.
  expect(problems).toEqual([])
})

it('alerts when a line stops moving, and when a message expires in it', async () => {
  fill(0)
  await comment(1)
  await idle()
  // Instagram keeps refusing for days.
  answer = rateLimited
  vi.setSystemTime(Date.now() + 13 * HOUR)
  await recoverReplies()
  expect(logged('Auto-reply line').at(-1)).toMatchObject({ level: 'error', stuck: true, waiting: 1 })
  expect(problems).toEqual(['AutoReplyLineStuck'])
  vi.setSystemTime(Date.now() + 7 * DAY)
  await advance(MIN)
  expect(rows(`SELECT dm_state AS dm, dm_failure_code AS code FROM reply_event`)).toEqual([{ dm: 'failed', code: 'window_closed' }])
  expect(problems.at(-1)).toBe('AutoReplyExpiredInLine')
})

it('alerts when a send breaks on a fault of ours, not on what Instagram answers', async () => {
  answer = () => new PlatformError('bad_response', { code: 100, httpStatus: 400 })
  await comment(1)
  await idle()
  expect(problems).toEqual([])
  answer = () => new TypeError('ours')
  await comment(2)
  await idle()
  expect(problems).toEqual(['TypeError'])
})
