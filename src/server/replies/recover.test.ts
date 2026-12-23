import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { migratedDrizzle } from '#/server/db/test-db'

const harness = vi.hoisted(() => ({
  current: undefined as unknown as ReturnType<typeof migratedDrizzle>,
  instances: new Map<string, string>(),
  created: [] as string[],
}))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))

const captured = vi.hoisted(() => vi.fn())
const problem = vi.hoisted(() => vi.fn())
const exception = vi.hoisted(() => vi.fn())
vi.mock('#/server/posthog', async (original) => ({
  ...(await original<object>()),
  captureUserEvent: captured,
  captureProblem: problem,
  captureServerException: exception,
}))

const { recoverReplies } = await import('./recover')

const NOW = Date.UTC(2026, 11, 3, 12)
const MIN = 60_000
const HOUR = 3_600_000
const DAY = 86_400_000
const rows = (sql: string) => harness.current.sqlite.prepare(sql).all()

/** An event received `age` ms ago and last changed `idle` ms ago. */
const event = (id: string, reply: string, dm: string | null, { age = 0, idle = 10 * MIN, wait = null as number | null } = {}) =>
  `('${id}', 'b1', 'c1', 'r1', 'cm-${id}', 'm', 'p-${id}', 'hi', ${NOW - age}, '${reply}', ${dm ? `'${dm}'` : 'NULL'}, ${wait ?? 'NULL'}, ${NOW - idle})`

const replyFailed = ['u1', { event: 'auto_reply_sent', properties: { platform: 'instagram', status: 'failed' } }]

beforeEach(() => {
  captured.mockClear()
  problem.mockClear()
  exception.mockClear()
  harness.instances.clear()
  harness.created.length = 0
  Object.assign(env, {
    COMMENT_AUTO_REPLY_ENABLED: 'true',
    REPLY: {
      get: async (id: string) => {
        const status = harness.instances.get(id)
        if (!status) throw new Error('instance.not_found')
        return { status: async () => ({ status }) }
      },
      create: async ({ id }: { id: string }) => {
        if (harness.instances.has(id)) throw new Error('instance.already_exists')
        harness.created.push(id)
        harness.instances.set(id, 'running')
      },
    },
  })
  harness.current = migratedDrizzle()
  harness.current.sqlite.exec(`
    INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co');
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana');
    INSERT INTO social_account (id, platform, platform_account_id) VALUES ('a1', 'instagram', '1');
    INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at)
      VALUES ('c1', 'b1', 'a1', 'instagram', 'active', '', 'u1', 0);
    INSERT INTO reply_rule (id, brand_id, connection_id, target, trigger, status, created_by_user_id) VALUES ('r1', 'b1', 'c1', 'all_posts', 'any_comment', 'active', 'u1');
    INSERT INTO reply_rate (key, window_start, count) VALUES ('public:1', ${NOW - 3 * 3_600_000}, 9), ('public:1', ${NOW - 1000}, 1);
  `)
})

const insert = (...values: string[]) =>
  harness.current.sqlite.exec(
    `INSERT INTO reply_event (id, brand_id, connection_id, rule_id, comment_id, media_id, commenter_id, comment_text, received_at, reply_state, dm_state, wait_until, updated_at) VALUES ${values.join(',')}`,
  )

describe('recoverReplies', () => {
  it('prunes comments past 30 days and old rate windows', async () => {
    insert(event('old', 'sent', null, { age: 31 * DAY }), event('new', 'sent', null))
    harness.current.sqlite.exec(`INSERT INTO reply_answered SELECT connection_id, comment_id, media_id, commenter_id, received_at FROM reply_event`)
    await recoverReplies(NOW)
    expect(rows(`SELECT count(*) AS n FROM reply_answered`)).toEqual([{ n: 1 }])
    expect(rows(`SELECT id FROM reply_event`)).toEqual([{ id: 'new' }])
    expect(rows(`SELECT count(*) AS n FROM reply_rate`)).toEqual([{ n: 1 }])
  })

  it('settles a send stuck mid-call as uncertain, and leaves a fresh one alone', async () => {
    insert(event('stuck', 'calling', 'calling', { idle: 6 * MIN }), event('busy', 'calling', null, { idle: MIN }))
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await recoverReplies(NOW)
    expect(logged.mock.calls).toMatchObject([[{ reply_event_id: 'stuck', public_reply_state: 'uncertain', private_message_state: 'uncertain' }]])
    logged.mockRestore()
    expect(rows(`SELECT id, reply_state AS reply, failure_code AS code, dm_state AS dm, dm_failure_code AS dmCode FROM reply_event ORDER BY id`)).toEqual([
      { id: 'busy', reply: 'calling', code: null, dm: null, dmCode: null },
      { id: 'stuck', reply: 'uncertain', code: 'uncertain', dm: 'uncertain', dmCode: 'uncertain' },
    ])
    // One for its reply and one for its message; the next sweep finds neither.
    await recoverReplies(NOW)
    expect(captured.mock.calls).toEqual([replyFailed, replyFailed])
  })

  it('never touches or restarts an event while one of its sends is mid-call, so the call still settles at five minutes', async () => {
    insert(event('mid', 'calling', 'none', { idle: 3 * MIN }))
    harness.instances.set('mid', 'errored')
    expect(await recoverReplies(NOW)).toEqual({ restarted: 0 })
    expect(harness.created).toEqual([])
    expect(rows(`SELECT updated_at AS at FROM reply_event`)).toEqual([{ at: NOW - 3 * MIN }])
    await recoverReplies(NOW + 3 * MIN)
    expect(rows(`SELECT reply_state AS reply, dm_state AS dm FROM reply_event`)).toEqual([{ reply: 'uncertain', dm: 'none' }])
    expect(await recoverReplies(NOW + 6 * MIN)).toEqual({ restarted: 1 })
    expect(harness.created).toEqual(['mid-r1'])
  })

  it('counts only instances it started', async () => {
    insert(event('slow', 'none', null))
    harness.instances.set('slow', 'running')
    expect(await recoverReplies(NOW)).toEqual({ restarted: 0 })
    expect(harness.created).toEqual([])
  })

  it('starts the queue of each lane that has sends in line and no run, and never restarts or gives up on one in line', async () => {
    // As a deploy from before the queue leaves them: waiting, with a time of their own and no lane.
    insert(event('capped', 'sent', 'none', { wait: NOW + 40 * MIN, idle: HOUR }), event('both', 'none', 'none', { idle: HOUR }))
    harness.current.sqlite.exec(`UPDATE reply_event SET dm_failure_code = 'waiting_limit', updated_at = ${NOW - HOUR};
      UPDATE reply_event SET failure_code = 'waiting_provider_limit' WHERE id = 'both'`)
    for (const id of ['both', 'both-r1', 'both-r2', 'both-r3', 'capped']) harness.instances.set(id, 'complete')
    expect(await recoverReplies(NOW)).toEqual({ restarted: 0 })
    expect(harness.created.map((id) => id.replace(/\d+$/, 'at')).sort()).toEqual(['queue-dm-1-at', 'queue-reply-1-at'])
    expect(rows(`SELECT DISTINCT reply_state AS reply, dm_state AS dm FROM reply_event WHERE id = 'both'`)).toEqual([{ reply: 'none', dm: 'none' }])
    // Running: left alone. Lost: started again under a new id. Not open yet: left to the run that waits for it.
    harness.created.length = 0
    harness.current.sqlite.exec(`UPDATE reply_lane SET retry_at = ${NOW - 3 * MIN}`)
    harness.instances.set(`queue-dm-1-${NOW - 3 * MIN}`, 'running')
    harness.instances.set(`queue-reply-1-${NOW - 3 * MIN}`, 'errored')
    await recoverReplies(NOW)
    expect(harness.created).toEqual([expect.stringMatching(/^queue-reply-1-/)])
    harness.created.length = 0
    harness.current.sqlite.exec(`UPDATE reply_lane SET retry_at = ${NOW + HOUR}`)
    await recoverReplies(NOW)
    expect(harness.created).toEqual([])
  })

  it("settles a link stuck mid-call, restarts a tapped link whose start was lost, and leaves an untapped one alone", async () => {
    insert(event('stuck', 'sent', 'sent', { idle: 6 * MIN }), event('lost', 'sent', 'sent'), event('untapped', 'sent', 'sent'))
    harness.current.sqlite.exec(`
      UPDATE reply_event SET link_state = 'calling', tapped_at = ${NOW - HOUR} WHERE id = 'stuck';
      UPDATE reply_event SET link_state = 'none', tapped_at = ${NOW - HOUR} WHERE id = 'lost';
      UPDATE reply_event SET link_state = 'none' WHERE id = 'untapped';
      UPDATE reply_event SET updated_at = ${NOW - 6 * MIN} WHERE id = 'stuck';
      UPDATE reply_event SET updated_at = ${NOW - 10 * MIN} WHERE id <> 'stuck';
    `)
    harness.instances.set('lost-link', 'errored')
    expect(await recoverReplies(NOW)).toEqual({ restarted: 1 })
    expect(harness.created).toEqual(['lost-link-r1'])
    expect(rows(`SELECT id, link_state AS link, link_failure_code AS code FROM reply_event ORDER BY id`)).toEqual([
      { id: 'lost', link: 'none', code: null },
      { id: 'stuck', link: 'uncertain', code: 'uncertain' },
      { id: 'untapped', link: 'none', code: null },
    ])
  })

  it('gives up on a tapped link whose every restart ended without sending', async () => {
    insert(event('doomed', 'sent', 'sent'))
    harness.current.sqlite.exec(`UPDATE reply_event SET link_state = 'none', tapped_at = ${NOW - HOUR}, updated_at = ${NOW - 10 * MIN}`)
    for (const id of ['doomed-link', 'doomed-link-r1', 'doomed-link-r2', 'doomed-link-r3']) harness.instances.set(id, 'errored')
    expect(await recoverReplies(NOW)).toEqual({ restarted: 0 })
    expect(rows(`SELECT reply_state AS reply, dm_state AS dm, link_state AS link, link_failure_code AS code FROM reply_event`)).toEqual([
      { reply: 'sent', dm: 'sent', link: 'failed', code: 'recovery_exhausted' },
    ])
    expect(captured.mock.calls).toEqual([replyFailed])
  })

  it('deletes the activity of a disconnected account left after its cleanup', async () => {
    insert(event('straggler', 'failed', null))
    harness.current.sqlite.exec(`UPDATE social_connection SET status = 'disconnected'`)
    await recoverReplies(NOW)
    expect(rows(`SELECT count(*) AS n FROM reply_event`)).toEqual([{ n: 0 }])
  })

  it('starts a send whose Workflow never ran, but not one just queued, and restarts a finished one under a new id', async () => {
    insert(
      event('lost', 'none', null),
      event('dmlost', 'sent', 'none'),
      event('queued', 'none', null, { idle: 30_000 }),
      event('errored', 'none', null),
    )
    harness.instances.set('errored', 'errored')
    expect(await recoverReplies(NOW)).toEqual({ restarted: 3 })
    expect(harness.created.sort()).toEqual(['dmlost', 'errored-r1', 'lost'])
  })

  it('gives up on a send whose every restart ended without sending', async () => {
    insert(event('doomed', 'none', 'none'))
    for (const id of ['doomed', 'doomed-r1', 'doomed-r2', 'doomed-r3']) harness.instances.set(id, 'errored')
    await recoverReplies(NOW)
    expect(rows(`SELECT reply_state AS reply, failure_code AS code, dm_state AS dm FROM reply_event`)).toEqual([
      { reply: 'failed', code: 'recovery_exhausted', dm: 'failed' },
    ])
    expect(captured.mock.calls).toEqual([replyFailed, replyFailed])
  })

  it('alerts on a send lost mid-call, one given up on, and a restart that breaks', async () => {
    insert(event('lost', 'calling', null), event('spent', 'none', null))
    for (const id of ['spent', 'spent-r1', 'spent-r2', 'spent-r3']) harness.instances.set(id, 'complete')
    await recoverReplies(NOW)
    expect(problem.mock.calls).toEqual([
      ['AutoReplyLostMidCall', 'cron', { reply_event_id: 'lost' }],
      ['AutoReplyGivenUp', 'cron', { reply_event_id: 'spent' }],
    ])
    const down = new Error('Workflows is down')
    ;(env.REPLY as unknown as { create: unknown }).create = () => Promise.reject(down)
    insert(event('new', 'none', null))
    await recoverReplies(NOW)
    expect(exception.mock.calls).toEqual([[down, 'cron', { reply_event_id: 'new' }]])
  })

  it('does nothing at all while the flag is off', async () => {
    insert(event('lost', 'none', null), event('old', 'sent', null, { age: 31 * DAY }), event('stuck', 'calling', null, { idle: 6 * MIN }))
    harness.current.sqlite.exec(`
      INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at)
        VALUES ('c2', 'b1', 'a1', 'instagram', 'disconnected', '', 'u1', 0);
      INSERT INTO reply_event (id, brand_id, connection_id, rule_id, comment_id, media_id, commenter_id, comment_text, received_at, reply_state, updated_at)
        VALUES ('straggler', 'b1', 'c2', 'r1', 'cm-s', 'm', 'p-s', 'hi', ${NOW}, 'failed', ${NOW});
    `)
    Object.assign(env, { COMMENT_AUTO_REPLY_ENABLED: 'false' })
    expect(await recoverReplies(NOW)).toEqual({ restarted: 0 })
    expect(rows(`SELECT id, reply_state AS state FROM reply_event ORDER BY id`)).toEqual([
      { id: 'lost', state: 'none' },
      { id: 'old', state: 'sent' },
      { id: 'straggler', state: 'failed' },
      { id: 'stuck', state: 'calling' },
    ])
    expect(rows(`SELECT count(*) AS n FROM reply_rate`)).toEqual([{ n: 2 }])
    expect(harness.created).toEqual([])
  })
})
