import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { migratedDrizzle } from '#/server/db/test-db'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))

const { listReplyActivity } = await import('./activity')

const dana = { userId: 'u1' }
const DAY = 86_400_000

beforeEach(() => {
  Object.assign(env, { COMMENT_AUTO_REPLY_ENABLED: 'true' })
  harness.current = migratedDrizzle()
  const now = Date.now()
  const events = [
    ['e1', 'b1', 'c1', 'r1', 'sent', now - 1000],
    ['e2', 'b1', 'c1', 'r1', 'calling', now - 2000],
    ['e3', 'b1', 'c1', 'r1', 'failed', now - 3000],
    ['e4', 'b1', 'c1', 'r1', 'sent', now - 31 * DAY],
    ['e5', 'b2', 'c2', 'r2', 'sent', now - 500],
    ['e6', 'b1', 'c3', 'r3', 'sent', now - 400],
  ]
  harness.current.sqlite.exec(`
    INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co'), ('u2', 'Eve', 'e@x.co');
    INSERT INTO brand (id, owner_user_id, name, created_at) VALUES ('b1', 'u1', 'Dana', 1), ('b2', 'u2', 'Eve', 2);
    INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES ('a1', 'instagram', '1', 'dana.studio'), ('a2', 'instagram', '2', 'old');
    INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at) VALUES
      ('c1', 'b1', 'a1', 'instagram', 'active', '', 'u1', 0),
      ('c2', 'b2', 'a1', 'instagram', 'active', '', 'u2', 0),
      ('c3', 'b1', 'a2', 'instagram', 'disconnected', '', 'u1', 0);
    INSERT INTO reply_rule (id, brand_id, connection_id, target, trigger, status, created_by_user_id) VALUES
      ('r1', 'b1', 'c1', 'all_posts', 'any_comment', 'active', 'u1'),
      ('r2', 'b2', 'c2', 'all_posts', 'any_comment', 'active', 'u2'),
      ('r3', 'b1', 'c3', 'all_posts', 'any_comment', 'active', 'u1');
    INSERT INTO reply_event (id, brand_id, connection_id, rule_id, comment_id, media_id, commenter_id, comment_text, received_at, reply_state) VALUES
      ${events.map(([id, b, c, r, state, at], i) => `('${id}', '${b}', '${c}', '${r}', 'cm${i}', 'm', 'p${i}', 'hi', ${at}, '${state}')`).join(',')};
  `)
})

const ids = async (input: Parameters<typeof listReplyActivity>[1] = {}) => {
  const result = await listReplyActivity(dana, input)
  return result.ok ? result.events.map((e) => e.id) : result.error
}

describe('listReplyActivity', () => {
  it("lists the brand's last 30 days, newest first, without another brand's or a disconnected account's", async () => {
    expect(await ids()).toEqual(['e1', 'e2', 'e3'])
    expect(await ids({ brandId: 'b2' })).toBe('not_found')
  })

  it('filters by account and by outcome, waiting being not sent yet', async () => {
    expect(await ids({ outcome: 'waiting' })).toEqual(['e2'])
    expect(await ids({ outcome: 'failed' })).toEqual(['e3'])
    expect(await ids({ connectionId: 'c2' })).toEqual([])
  })

  it("matches an outcome reached by the message too, and shows a message-only event's message", async () => {
    harness.current.sqlite.exec(`UPDATE reply_event SET reply_state = 'skipped', dm_state = 'failed', dm_failure_code = 'messages_closed' WHERE id = 'e1'`)
    expect(await ids({ outcome: 'failed' })).toEqual(['e1', 'e3'])
    const result = await listReplyActivity(dana, {})
    expect(result.ok && result.events[0]).toMatchObject({ replyState: 'skipped', dmState: 'failed', dmFailureCode: 'messages_closed' })
  })

  it("matches Ask first's link: sent as text, failed, and waiting only once tapped", async () => {
    harness.current.sqlite.exec(`
      UPDATE reply_event SET dm_state = 'sent', link_state = 'skipped', link_failure_code = 'sent_as_text' WHERE id = 'e1';
      UPDATE reply_event SET reply_state = 'sent', dm_state = 'sent', link_state = 'none' WHERE id = 'e2';
      UPDATE reply_event SET reply_state = 'sent', dm_state = 'sent', link_state = 'failed', link_failure_code = 'window_closed' WHERE id = 'e3';
    `)
    expect(await ids({ outcome: 'sent_as_text' })).toEqual(['e1'])
    expect(await ids({ outcome: 'failed' })).toEqual(['e3'])
    // Waiting for the person to tap isn't waiting to send.
    expect(await ids({ outcome: 'waiting' })).toEqual([])
    harness.current.sqlite.exec(`UPDATE reply_event SET tapped_at = ${Date.now()} WHERE id = 'e2'`)
    expect(await ids({ outcome: 'waiting' })).toEqual(['e2'])
  })

  it('says when each waiting send goes out at the earliest, and no time once its lane is open', async () => {
    const soon = Date.now() + 600_000
    harness.current.sqlite.exec(`
      UPDATE reply_event SET reply_state = 'none', failure_code = 'waiting_limit', dm_state = 'none', dm_failure_code = 'waiting_provider_limit' WHERE id IN ('e1', 'e2');
      UPDATE reply_event SET dm_wait_until = ${soon + 1000} WHERE id = 'e2';
      INSERT INTO reply_lane (key, retry_at) VALUES ('public:1', ${Date.now() - 1000}), ('private:1', ${soon}), ('private:2', ${soon + 9000});
    `)
    const result = await listReplyActivity(dana, {})
    expect(result.ok && result.events.map((e) => [e.replyWaitUntil, e.dmWaitUntil, e.linkWaitUntil])).toEqual([
      [null, new Date(soon), null],
      [null, new Date(soon + 1000), null],
      [null, null, null],
    ])
  })

  it('is not found while the flag is off', async () => {
    Object.assign(env, { COMMENT_AUTO_REPLY_ENABLED: 'false' })
    expect(await ids()).toBe('not_found')
  })
})
