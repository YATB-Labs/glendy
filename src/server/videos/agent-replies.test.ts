import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { migratedDrizzle } from '#/server/db/test-db'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/posthog', () => ({ getServerPostHog: vi.fn(), captureServerException: vi.fn() }))
vi.mock('#/server/carousel/processor', () => ({ processorFetch: vi.fn() }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))

const { editVideoReply, sendVideoReplies, sendVideoRepliesInput } = await import('./agent-replies')
const { createVideoCommentReply, deleteVideoComment, listVideoComments } = await import('./comments')
const { emailReplies } = await import('./reply-emails')
const { openSharedVideo } = await import('./share')

const emails: { to: string; text: string }[] = []
Object.assign(env, { EMAIL_FROM: 'hi@glendy.test', EMAIL: { send: async (email: { to: string; text: string }) => void emails.push(email) }, TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'), BETTER_AUTH_URL: 'https://glendy.test' })

const NOT_FOUND = { ok: false, error: 'not_found' }
const dana = { userId: 'dana' }
const sam = { userId: 'sam' }
const claude = { ...dana, via: 'mcp' as const, client: { name: 'claude-code' } }
const NOW = Date.now() + 60_000
const sql = (statement: string) => harness.current.sqlite.exec(statement)
const must = <R extends { ok: boolean }>(result: R) => {
  expect(result).toMatchObject({ ok: true })
  return result as Extract<R, { ok: true }>
}

/** Claude's answer to Priya, who asked in `q`. It waits. */
const draft = async (body = 'Six seconds now.', more: object = {}) => must(await createVideoCommentReply(claude, { commentId: 'q', body, forGuests: true, ...more })).commentId
const send = (replies: { commentId: string; body?: string; lastCommentId?: string; resolve?: boolean }[], more: object = {}, actor: Parameters<typeof sendVideoReplies>[0] = dana) =>
  sendVideoReplies(actor, sendVideoRepliesInput.parse({ videoId: 'v1', replies: replies.map((reply) => ({ body: 'Six seconds now.', lastCommentId: 'q', ...reply })), ...more }))
const thread = async () => must(await listVideoComments(dana, { videoId: 'v1', status: 'all' })).comments.find((found) => found.id === 'q')!
/** What Priya reads on the page behind the link. */
const forGuest = async () => {
  const opened = await openSharedVideo({ userId: 'priya' }, { link: 'tok' })
  return opened.ok ? opened.video.comments.flatMap((found) => found.replies.map((reply) => [reply.author.name, reply.body])) : opened.error
}

beforeEach(() => {
  vi.restoreAllMocks()
  Object.assign(env, { VIDEO_EDITING_ENABLED: 'true' })
  emails.length = 0
  harness.current = migratedDrizzle()
  sql(`
    INSERT INTO user (id, name, email, email_verified) VALUES ('dana', 'Dana', 'dana@x.co', 1), ('sam', 'Sam', 'sam@x.co', 1), ('priya', 'Priya', 'priya@guest.co', 1), ('eve', 'Eve', 'eve@y.co', 1);
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'dana', 'Dana Films'), ('b2', 'eve', 'Other');
    INSERT INTO brand_member (brand_id, user_id, role) VALUES ('b1', 'sam', 'member');
    INSERT INTO video (id, brand_id, slug, title) VALUES ('v1', 'b1', 'launch', 'Launch day'), ('v2', 'b1', 'other', 'Other');
    INSERT INTO video_draft (id, video_id, file_name, content_type, size_bytes, status, object_key, version_number) VALUES
      ('d1', 'v1', '1.mp4', 'video/mp4', 4, 'ready', 'k1', 1), ('d2', 'v1', '2.mp4', 'video/mp4', 4, 'uploading', 'k2', 2);
    INSERT INTO video_share (video_id, token, access) VALUES ('v1', 'tok', 'link'), ('v2', 'tok2', 'link');
    INSERT INTO video_comment (id, draft_id, author_user_id, from_guest, team_only, body, created_at) VALUES
      ('q', 'd1', 'priya', 1, 0, 'Longer price card?', ${Date.now() - 3_600_000}), ('inside', 'd1', 'sam', 0, 1, 'Budget?', ${Date.now() - 3_600_000});
  `)
})

describe("an agent's reply for guests", () => {
  it('waits where only the team sees it, then reaches guests and their email under the name of who sent it', async () => {
    const id = await draft()
    expect((await thread()).replies).toMatchObject([{ id, agent: 'Claude', unsent: true, teamOnly: true }])
    expect(await forGuest()).toEqual([])
    await emailReplies(Date.now() + 600_000)
    expect(emails).toEqual([])

    expect(await send([{ commentId: id, body: 'Six seconds now. Enough?' }], {}, sam)).toEqual({ ok: true, commentIds: [id] })
    expect(await thread()).toMatchObject({ resolvedAt: null, replies: [{ id, agent: 'Claude', unsent: false, teamOnly: false, author: { name: 'Sam' } }] })
    expect(await forGuest()).toEqual([['Sam', 'Six seconds now. Enough?']])
    // The wait starts when it is sent, however long ago it was written.
    await emailReplies(Date.now() + 60_000)
    expect(emails).toEqual([])
    await emailReplies(Date.now() + 360_000)
    expect(emails.map((email) => email.to)).toEqual(['priya@guest.co'])
    expect(emails[0].text).toContain('Six seconds now. Enough?')
  })

  it('is only for a thread that guests see, and only an agent leaves one', async () => {
    expect(await createVideoCommentReply(claude, { commentId: 'inside', body: 'X', forGuests: true })).toEqual({ ok: false, error: 'team_only_thread' })
    must(await createVideoCommentReply(dana, { commentId: 'q', body: 'Mine', forGuests: true }))
    must(await createVideoCommentReply(claude, { commentId: 'q', body: 'What do you think?' }))
    expect((await thread()).replies.map((reply) => [reply.unsent, reply.teamOnly])).toEqual([[false, true], [false, true]])
  })

  it('goes out once, whatever is retried afterwards', async () => {
    const requestId = crypto.randomUUID()
    const id = await draft(undefined, { requestId })
    must(await send([{ commentId: id }]))
    const sent = await thread()
    must(await send([{ commentId: id }]))
    expect(await send([{ commentId: id, body: 'Other words' }], {}, sam)).toEqual({ ok: false, error: 'already_sent', commentIds: [id] })
    for (const forGuests of [true, false]) expect(await createVideoCommentReply(claude, { commentId: 'q', body: 'Again', forGuests, requestId })).toEqual(NOT_FOUND)
    expect(await editVideoReply(dana, { commentId: id, body: 'Late' })).toEqual({ ok: false, error: 'not_waiting' })
    expect(await deleteVideoComment(dana, { commentId: id, onlyUnsent: true })).toEqual({ ok: false, error: 'not_waiting' })
    expect(await thread()).toEqual(sent)
  })

  it('stops when someone wrote in the thread since the approver looked', async () => {
    const id = await draft()
    sql(`INSERT INTO video_comment (id, draft_id, parent_id, author_user_id, from_guest, team_only, body, created_at) VALUES ('q2', 'd1', 'q', 'priya', 1, 0, 'Never mind.', ${Date.now() + 1})`)
    expect(await send([{ commentId: id, resolve: true }])).toEqual({ ok: false, error: 'thread_changed', commentIds: [id] })
    expect(await thread()).toMatchObject({ resolvedAt: null })
    must(await send([{ commentId: id, lastCommentId: 'q2' }]))
  })

  // What happens between the check and the write, which are two requests to the database.
  it.each([
    ['a guest writes', `INSERT INTO video_comment (id, draft_id, parent_id, author_user_id, from_guest, team_only, body, created_at) VALUES ('q2', 'd1', 'q', 'priya', 1, 0, 'Never mind.', ${Date.now() + 1})`],
    ['a teammate discards one', `DELETE FROM video_comment WHERE body = 'Two'`],
    ['a teammate sends one', `UPDATE video_comment SET unsent = 0, team_only = 0, created_at = ${NOW + 1} WHERE body = 'Two'`],
  ])('sends none, and resolves nothing, when %s in the same moment', async (_, statement) => {
    const ids = [await draft('One'), await draft('Two')]
    // So that the teammate's has the very time that this one would get.
    vi.spyOn(Date, 'now').mockReturnValue(NOW)
    const batch = harness.current.db.batch.bind(harness.current.db)
    vi.spyOn(harness.current.db, 'batch').mockImplementationOnce((queries) => (sql(statement), batch(queries)))
    expect(await send(ids.map((commentId) => ({ commentId, resolve: true })))).toEqual({ ok: false, error: 'thread_changed', commentIds: ids })
    expect(await thread()).toMatchObject({ resolvedAt: null })
    expect((await thread()).replies.find((reply) => reply.id === ids[0])).toMatchObject({ unsent: true, teamOnly: true, body: 'One' })
  })

  it('sends several in their order, also in one thread, and resolves only when asked, keeping the time of one resolved before', async () => {
    const ids = [await draft('One'), await draft('Two')]
    sql(`UPDATE video_comment SET resolved_at = 5 WHERE id = 'q'`)
    must(await send([{ commentId: ids[1], body: 'Two', resolve: true }, { commentId: ids[0], body: 'One' }]))
    expect(await forGuest()).toEqual([['Dana', 'Two'], ['Dana', 'One']])
    expect((await thread()).resolvedAt).toEqual(new Date(5))
    sql(`UPDATE video_comment SET resolved_at = NULL`)
    const last = ids[0]
    must(await send([{ commentId: await draft('Three'), body: 'Three', lastCommentId: last, resolve: true }]))
    expect((await thread()).resolvedAt).toBeInstanceOf(Date)
  })

  it('resolves only the threads whose reply asks for it', async () => {
    sql(`INSERT INTO video_comment (id, draft_id, author_user_id, from_guest, team_only, body) VALUES ('other', 'd1', 'priya', 1, 0, 'And the logo?')`)
    const onLogo = await draft('Bigger now.', { commentId: 'other' })
    must(await send([{ commentId: await draft(), resolve: true }, { commentId: onLogo, body: 'Bigger now.', lastCommentId: 'other' }]))
    const { comments } = must(await listVideoComments(dana, { videoId: 'v1', status: 'open' }))
    expect(comments.map((comment) => comment.id).sort()).toEqual(['inside', 'other'])
  })

  it('sends none when one can’t go', async () => {
    const id = await draft()
    const note = must(await createVideoCommentReply(claude, { commentId: 'q', body: 'For the team' })).commentId
    const early = await draft('In v2', { moment: { draftId: 'd2', timeMs: 0 } })
    const last = { lastCommentId: note }
    for (const other of [note, 'q', 'inside', 'nope']) expect(await send([{ commentId: id, ...last }, { commentId: other, ...last }])).toEqual({ ...NOT_FOUND, commentIds: [other] })
    expect(await send([{ commentId: id, ...last }, { commentId: early, ...last }])).toEqual({ ok: false, error: 'version_not_ready', commentIds: [early] })
    for (const closed of [`access = 'team'`, `access = 'link', off_at = 1`]) {
      sql(`UPDATE video_share SET ${closed}`)
      expect(await send([{ commentId: id, ...last }])).toEqual({ ok: false, error: 'not_shared' })
    }
    sql(`UPDATE video_share SET off_at = NULL`)
    expect(await forGuest()).toEqual([])
  })

  it('is sent by the team alone, not by a review key, another brand, or through another video', async () => {
    const id = await draft()
    for (const actor of [{ ...dana, onlyVideoId: 'v1' }, { userId: 'eve' }, { userId: 'priya' }]) expect(await send([{ commentId: id }], {}, actor)).toEqual(NOT_FOUND)
    expect(await send([{ commentId: id }], { videoId: 'v2' })).toEqual({ ...NOT_FOUND, commentIds: [id] })
    expect(await editVideoReply({ userId: 'eve' }, { commentId: id, body: 'X' })).toEqual(NOT_FOUND)
    expect((await thread()).replies[0].unsent).toBe(true)
  })

  it('takes other words and can be discarded while it waits', async () => {
    const id = await draft()
    expect(must(await editVideoReply(sam, { commentId: id, body: 'Seven.' })).thread.replies).toMatchObject([{ body: 'Seven.', unsent: true, agent: 'Claude' }])
    expect(await editVideoReply(dana, { commentId: 'q', body: 'X' })).toEqual({ ok: false, error: 'not_waiting' })
    must(await deleteVideoComment(dana, { commentId: id, onlyUnsent: true }))
    expect((await thread()).replies).toEqual([])
  })
})
