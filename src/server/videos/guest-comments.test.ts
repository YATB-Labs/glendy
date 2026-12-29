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

const guests = await import('./guest-comments')
const team = await import('./comments')
const { getVideoSharing, openSharedVideo, updateVideoSharing } = await import('./share')

const dana = { userId: 'dana' }
const priya = { userId: 'priya' }
const eve = { userId: 'eve' }
const NEW = { userId: 'new' }
type Viewer = { userId: string } | null
const NOT_FOUND = { ok: false, error: 'not_found' }
const refused = (error: string) => ({ ok: false, error })
let link: string
let fast: string[]

type Result = { ok: true } | { ok: false; error: string }
function must<T extends Result>(result: T) {
  if (!result.ok) throw new Error(result.error)
  return result as Extract<T, { ok: true }>
}
const post = (viewer: Viewer, more: Partial<Parameters<typeof guests.postSharedComment>[1]> = {}) => guests.postSharedComment(viewer, { link, draftId: 'd2', timeMs: null, body: 'Longer price card', ...more })
const reply = (viewer: Viewer, commentId: string, more: Partial<Parameters<typeof guests.replyToSharedComment>[1]> = {}) => guests.replyToSharedComment(viewer, { link, commentId, body: 'Still too short', ...more })
const edit = (viewer: Viewer, commentId: string, body = 'Changed') => guests.editSharedComment(viewer, { link, commentId, body })
const remove = (viewer: Viewer, commentId: string) => guests.deleteSharedComment(viewer, { link, commentId })
const say = async (draftId: string, teamOnly: boolean, more = {}) => must(await team.createVideoComment(dana, { draftId, body: 'From the team', timeMs: null, teamOnly, ...more })).commentId
const answer = async (commentId: string, teamOnly: boolean) => must(await team.createVideoCommentReply(dana, { commentId, body: 'From the team', teamOnly })).commentId
const forTeam = async () => must(await team.listVideoComments(dana, { videoId: 'v1', status: 'all' })).comments
const forGuests = async (viewer: Viewer = null) => must(await openSharedVideo(viewer, { link })).video.comments
const share = async (input: Partial<Parameters<typeof updateVideoSharing>[1]>) => must(await updateVideoSharing(dana, { videoId: 'v1', ...input }))

beforeEach(async () => {
  fast = []
  Object.assign(env, { VIDEO_EDITING_ENABLED: 'true', BETTER_AUTH_URL: 'https://glendy.test', AUTH_LIMITER: { limit: async ({ key }: { key: string }) => ({ success: !fast.some((userId) => key.startsWith(userId)) }) } })
  harness.current = migratedDrizzle()
  // Someone who just confirmed their email has no name. Mal never confirmed theirs.
  harness.current.sqlite.exec(`
    INSERT INTO user (id, name, email, email_verified) VALUES
      ('dana', 'Dana', 'dana@x.co', 1), ('priya', 'Priya', 'priya@guest.co', 1), ('eve', 'Eve', 'eve@y.co', 1), ('new', '', 'new@guest.co', 1), ('mal', 'Mal', 'mal@guest.co', 0);
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'dana', 'Dana Films');
    INSERT INTO video (id, brand_id, slug, title) VALUES ('v1', 'b1', 'launch', 'Launch day'), ('v2', 'b1', 'other', 'Other');
    INSERT INTO video_draft (id, video_id, file_name, content_type, size_bytes, status, object_key, version_number, duration_ms) VALUES
      ('d1', 'v1', '1.mp4', 'video/mp4', 4, 'ready', 'k1', 1, 9000), ('d2', 'v1', '2.mp4', 'video/mp4', 4, 'ready', 'k2', 2, 9000),
      ('d3', 'v1', '3.mp4', 'video/mp4', 4, 'uploading', 'k3', 3, NULL), ('o1', 'v2', 'o.mp4', 'video/mp4', 4, 'ready', 'k4', 1, 9000);
  `)
  const { sharing } = must(await getVideoSharing(dana, { videoId: 'v1' }))
  link = new URL(sharing.url).searchParams.get('link')!
  await share({ access: 'link', linkRole: 'comment' })
})

describe('a guest’s comment', () => {
  it('shows to everyone as theirs, and to the team as a guest’s', async () => {
    const { commentId } = must(await post(priya, { timeMs: 4000 }))
    const [mine] = await forGuests(priya)
    expect(mine).toMatchObject({ id: commentId, body: 'Longer price card', versionNumber: 2, timeMs: 4000, author: { name: 'Priya', you: true, guest: true } })
    expect((await forGuests())[0].author).toEqual({ name: 'Priya', you: false, guest: true })
    expect((await forTeam())[0]).toMatchObject({ id: commentId, teamOnly: false, agent: null, author: { name: 'Priya', you: false, guest: true } })
  })

  it('stays a guest’s after they join the team, and what the team writes here is not one', async () => {
    must(await post(priya))
    harness.current.sqlite.exec(`INSERT INTO brand_member (brand_id, user_id, role) VALUES ('b1', 'priya', 'member')`)
    must(await post(priya, { timeMs: 1 }))
    expect((await forTeam()).map((thread) => thread.author.guest)).toEqual([true, false])
  })

  it('needs a confirmed email, and a name from someone new', async () => {
    for (const viewer of [null, { userId: 'mal' }]) expect(await post(viewer)).toEqual(refused('signed_out'))
    expect(await post(NEW)).toEqual(refused('name_needed'))
    expect(await forGuests()).toEqual([])
    must(await post(NEW, { name: 'Nico', timeMs: 1 }))
    // It is theirs from then on, and nobody's name changes here.
    must(await post(NEW, { name: 'Dana', timeMs: 2 }))
    must(await post(priya, { name: 'Dana', timeMs: 3 }))
    expect((await forGuests()).map((thread) => thread.author.name)).toEqual(['Nico', 'Nico', 'Priya'])
  })

  it('needs a link that is on and lets them comment', async () => {
    const { commentId } = must(await post(priya))
    const everything = () => Promise.all([post(priya), reply(priya, commentId), edit(priya, commentId), remove(priya, commentId)])
    await share({ linkRole: 'view' })
    for (const result of await everything()) expect(result).toEqual(refused('view_only'))
    await share({ access: 'invited' })
    for (const result of await everything()) expect(result).toEqual(refused('no_access'))
    await share({ access: 'link', linkRole: 'comment', offAt: 'now' })
    for (const result of await everything()) expect(result).toEqual(refused('link_off'))
    link = 'nope'
    for (const result of await everything()) expect(result).toEqual(NOT_FOUND)
    expect(await forTeam()).toMatchObject([{ body: 'Longer price card', replies: [] }])
  })

  it('goes on a version of this video whose file is here, at a moment in it', async () => {
    for (const draftId of ['d3', 'o1', 'nope']) expect(await post(priya, { draftId })).toEqual(NOT_FOUND)
    expect(await post(priya, { timeMs: 9001 })).toEqual({ ok: false, error: 'past_end', durationMs: 9000 })
    // The version they were watching when a newer one arrived.
    must(await post(priya, { draftId: 'd1' }))
    expect(await forGuests()).toMatchObject([{ versionNumber: 1 }])
  })

  it('posts once however often it is sent, also when they write too fast', async () => {
    const requestId = crypto.randomUUID()
    const { commentId } = must(await post(priya, { requestId }))
    fast = ['priya']
    expect(await post(priya)).toEqual(refused('too_fast'))
    expect(await post(priya, { requestId, body: 'Longer, please' })).toEqual({ ok: true, commentId })
    expect(await forGuests()).toMatchObject([{ id: commentId, body: 'Longer, please' }])
    expect(await reply(priya, commentId)).toEqual(refused('too_fast'))
  })

  it('never takes the id of another, so that no answer lands under it', async () => {
    const requestId = crypto.randomUUID()
    const first = must(await post(priya, { requestId })).commentId
    expect(must(await post(eve, { requestId, body: 'From Eve' })).commentId).not.toBe(first)
    must(await remove(priya, first))
    harness.current.sqlite.exec(`INSERT INTO video_share (video_id, token, access, link_role) VALUES ('v2', 'other', 'link', 'comment')`)
    expect(must(await post(priya, { link: 'other', draftId: 'o1', requestId })).commentId).not.toBe(first)
    expect(await team.createVideoCommentReply(dana, { commentId: first, body: 'For Priya' })).toEqual(NOT_FOUND)
  })
})

describe('a guest’s reply', () => {
  it('goes in the thread they see, also under another reply', async () => {
    const thread = await say('d1', false)
    const inThread = await answer(thread, false)
    must(await reply(priya, inThread, { body: 'One' }))
    must(await reply(priya, thread, { body: 'Two' }))
    const [{ replies }] = await forGuests()
    expect(replies.map((one) => one.body).sort()).toEqual(['From the team', 'One', 'Two'])
  })

  it('never reaches what the link does not show', async () => {
    const thread = await say('d2', false)
    const hidden = [await say('d2', true), await answer(thread, true), await say('d3', false), await say('o1', false), 'nope']
    for (const commentId of hidden) for (const act of [reply, edit, remove]) expect(await act(priya, commentId)).toEqual(NOT_FOUND)
    expect((await forTeam()).flatMap((one) => [one.body, ...one.replies.map((of) => of.body)])).toEqual(Array(4).fill('From the team'))
  })

  it('opens a resolved thread again, once', async () => {
    const thread = await say('d2', false)
    const resolve = async () => must(await team.setVideoCommentResolved(dana, { commentId: thread, resolved: true }))
    const resolved = async () => (await forTeam())[0].resolvedAt !== null
    await resolve()
    await answer(thread, false)
    expect(await resolved()).toBe(true)
    const requestId = crypto.randomUUID()
    must(await reply(priya, thread, { requestId }))
    expect(await resolved()).toBe(false)
    // Later than the reply, like anything a person does after reading it.
    harness.current.sqlite.exec(`UPDATE video_comment SET resolved_at = created_at + 60000 WHERE id = '${thread}'`)
    must(await reply(priya, thread, { requestId }))
    expect(await resolved()).toBe(true)
  })
})

describe('changing and deleting', () => {
  it('is for their own comments', async () => {
    const { commentId } = must(await post(priya))
    for (const act of [edit, remove]) expect(await act(eve, commentId)).toEqual(NOT_FOUND)
    for (const act of [edit, remove]) expect(await act(null, commentId)).toEqual(refused('signed_out'))
    must(await edit(priya, commentId, 'Six seconds'))
    expect(await forTeam()).toMatchObject([{ body: 'Six seconds' }])
    must(await remove(priya, commentId))
    expect(await forTeam()).toEqual([])
  })

  it('is not for what they wrote as a part of the team they left', async () => {
    harness.current.sqlite.exec(`INSERT INTO brand_member (brand_id, user_id, role) VALUES ('b1', 'priya', 'member')`)
    const write = async (teamOnly: boolean) => must(await team.createVideoComment(priya, { draftId: 'd2', body: 'As the team', timeMs: null, teamOnly })).commentId
    const [shown, hidden] = [await write(false), await write(true)]
    const answered = must(await team.createVideoCommentReply(priya, { commentId: shown, body: 'As the team', teamOnly: true })).commentId
    const before = await forTeam()
    harness.current.sqlite.exec(`DELETE FROM brand_member WHERE user_id = 'priya'`)
    for (const commentId of [shown, hidden]) {
      for (const act of [edit, remove]) expect(await act(priya, commentId)).toEqual(NOT_FOUND)
      // A comment of its own.
      must(await remove(priya, must(await post(priya, { requestId: commentId })).commentId))
    }
    must(await remove(priya, must(await reply(priya, shown, { requestId: answered })).commentId))
    expect(await forTeam()).toEqual(before)
    // Nor by sending again what they wrote through the link while they were in the team.
    harness.current.sqlite.exec(`INSERT INTO brand_member (brand_id, user_id, role) VALUES ('b1', 'priya', 'member')`)
    const requestId = crypto.randomUUID()
    must(await post(priya, { requestId }))
    harness.current.sqlite.exec(`DELETE FROM brand_member WHERE user_id = 'priya'`)
    expect(await post(priya, { requestId, body: 'Changed' })).toEqual(NOT_FOUND)
  })

  it('keeps a comment that anyone answered, also when only the team sees the answer', async () => {
    const { commentId } = must(await post(priya))
    await answer(commentId, true)
    const mine = must(await reply(priya, commentId)).commentId
    expect(await remove(priya, commentId)).toEqual(refused('cannot_delete'))
    must(await remove(priya, mine))
    expect(await remove(priya, commentId)).toEqual(refused('cannot_delete'))
    expect(await forTeam()).toMatchObject([{ id: commentId, replies: [{ body: 'From the team' }] }])
  })
})
