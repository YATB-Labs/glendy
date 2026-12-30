import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { migratedDrizzle } from '#/server/db/test-db'
import { settled } from '#/server/test-workers-env'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/posthog', () => ({ getServerPostHog: vi.fn(), captureServerException: vi.fn() }))
vi.mock('#/server/carousel/processor', () => ({ processorFetch: vi.fn() }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))

const { sendNotifications } = await import('./send')
const { getNotificationSettings, setNotificationEmail } = await import('./settings')
const { askForVideoAccess, addVideoPeople } = await import('#/server/videos/share')
const { deleteSharedComment, editSharedComment, postSharedComment, replyToSharedComment } = await import('#/server/videos/guest-comments')
const { getServerPostHog } = await import('#/server/posthog')

type Email = { to: string; replyTo?: string; subject: string; text: string; html: string }
const emails: Email[] = []
const sendEmail = vi.fn<(email: Email) => Promise<void>>()
Object.assign(env, {
  EMAIL_FROM: 'hi@glendy.test',
  EMAIL: { send: sendEmail },
  AUTH_LIMITER: { limit: async () => ({ success: true }) },
  TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
  BETTER_AUTH_URL: 'https://glendy.test',
})

const MINUTE = 60_000
const dana = { userId: 'dana' }
const sam = { userId: 'sam' }
const priya = { userId: 'priya' }
const sql = (statement: string) => harness.current.sqlite.exec(statement)
const rows = (statement: string) => harness.current.sqlite.prepare(statement).all()
/** The cron, this many minutes from now. */
const sweep = (minutes = 6) => sendNotifications({ now: Date.now() + minutes * MINUTE })
const to = () => emails.map((email) => email.to).sort()

type Result = { ok: true } | { ok: false; error: string }
function must<T extends Result>(result: T) {
  if (!result.ok) throw new Error(result.error)
  return result as Extract<T, { ok: true }>
}
const says = async (body: string, more: { draftId?: string; timeMs?: number; requestId?: string } = {}, viewer = priya) =>
  must(await postSharedComment(viewer, { link: 'tok', draftId: 'd2', timeMs: null, body, ...more })).commentId

beforeEach(() => {
  Object.assign(env, { VIDEO_EDITING_ENABLED: 'true' })
  vi.mocked(getServerPostHog).mockReset()
  emails.length = 0
  sendEmail.mockReset().mockImplementation(async (email) => void emails.push(email))
  vi.spyOn(console, 'error').mockImplementation(() => {})
  harness.current = migratedDrizzle()
  sql(`
    INSERT INTO user (id, name, email, email_verified) VALUES
      ('dana', 'Dana', 'dana@x.co', 1), ('sam', 'Sam', 'sam@x.co', 1), ('priya', 'Priya', 'priya@guest.co', 1), ('eve', 'Eve', 'eve@y.co', 1);
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'dana', 'Dana Films');
    INSERT INTO brand_member (brand_id, user_id, role) VALUES ('b1', 'sam', 'member');
    INSERT INTO video (id, brand_id, slug, title) VALUES ('v1', 'b1', 'launch', 'Launch day');
    INSERT INTO video_draft (id, video_id, file_name, content_type, size_bytes, status, object_key, version_number) VALUES
      ('d1', 'v1', '1.mp4', 'video/mp4', 4, 'ready', 'k1', 1), ('d2', 'v1', '2.mp4', 'video/mp4', 4, 'ready', 'k2', 2);
    INSERT INTO video_share (video_id, token, access) VALUES ('v1', 'tok', 'link');
  `)
})

describe('a guest comments', () => {
  it('tells everyone in the team once, with the words, the moment and a way there', async () => {
    await says('Longer price card?', { timeMs: 4000 })
    await sweep(4)
    expect(emails).toEqual([])
    await sweep()
    await sweep(12)
    expect(to()).toEqual(['dana@x.co', 'sam@x.co'])
    const [{ subject, text, html, replyTo }] = emails
    expect(subject).toBe('Priya commented on “Launch day”')
    for (const body of [text, html]) for (const words of ['Priya, version 2 at 0:04', 'Longer price card?', 'Open the video']) expect(body).toContain(words)
    expect(new URL(/https:\S+/.exec(text)![0]).searchParams.get('next')).toBe('/videos/v1?v=2')
    const settingsUrl = /Choose your emails: (\S+)/.exec(text)![1]
    expect(new URL(settingsUrl).searchParams.get('next')).toBe('/videos/v1?share=1')
    expect(html).toContain(`<a href="${settingsUrl}">`)
    // The page names guests without their address, and so does this.
    expect(text + html).not.toContain('priya@guest.co')
    expect(replyTo).toBeUndefined()
  })

  it('makes one message of several, as they are when it goes out', async () => {
    const first = await says('Cut the intro')
    const gone = await says('Never mind')
    await says('Too loud', { draftId: 'd1', timeMs: 1000 })
    must(await replyToSharedComment(priya, { link: 'tok', commentId: first, body: 'And the outro' }))
    must(await editSharedComment(priya, { link: 'tok', commentId: first, body: 'Shorten the intro' }))
    must(await deleteSharedComment(priya, { link: 'tok', commentId: gone }))
    await sweep()
    expect(emails).toHaveLength(2)
    expect(emails[0].subject).toBe('3 new comments on “Launch day”')
    for (const words of ['Shorten the intro', 'Too loud', 'And the outro']) expect(emails[0].text).toContain(words)
    for (const words of ['Cut the intro', 'Never mind']) expect(emails[0].text).not.toContain(words)
    expect(new URL(/https:\S+/.exec(emails[0].text)![0]).searchParams.get('next')).toBe('/videos/v1')
  })

  it('says nothing when all of it was deleted, about a retry, or about what the team writes on that page', async () => {
    must(await deleteSharedComment(priya, { link: 'tok', commentId: await says('Oops') }))
    await says('From inside', {}, sam)
    await sweep()
    expect(emails).toEqual([])
    const requestId = crypto.randomUUID()
    await says('Hello', { requestId })
    await sweep()
    await says('Hello', { requestId })
    await sweep(20)
    expect(emails).toHaveLength(2)
    // Its event is cleaned up by now.
    sql('DELETE FROM notification_event')
    sql('UPDATE video_comment SET created_at = created_at - 8 * 86400000')
    await says('Hello', { requestId })
    await sweep(20)
    expect(emails).toHaveLength(2)
  })

  it('makes no link or markup of what a stranger typed', async () => {
    sql(`UPDATE user SET name = 'Ann evil.com\nBcc: x' WHERE id = 'priya'`)
    await says('See <b>https://evil.com</b>')
    await sweep()
    expect(emails[0].subject).not.toMatch(/evil\.com|\n/)
    expect(emails[0].html).not.toMatch(/evil\.com|<b>/)
    // The button and the settings.
    expect(emails[0].html.match(/href=/g)).toHaveLength(2)
  })
})

describe('who is told', () => {
  const settings = async (actor: { userId: string }) => must(await getNotificationSettings(actor, { videoId: 'v1' })).emails
  const turn = (actor: { userId: string }, type: 'video_guest_comment' | 'video_access_request', enabled: boolean) => setNotificationEmail(actor, { videoId: 'v1', type, enabled })

  it('is each for themselves, and members have no switch for access requests', async () => {
    expect(await settings(dana)).toEqual([{ type: 'video_guest_comment', enabled: true }, { type: 'video_access_request', enabled: true }])
    expect(await settings(sam)).toEqual([{ type: 'video_guest_comment', enabled: true }])
    expect(must(await turn(sam, 'video_guest_comment', false)).emails).toEqual([{ type: 'video_guest_comment', enabled: false }])
    expect(await turn(sam, 'video_access_request', false)).toEqual({ ok: false, error: 'not_available' })
    expect(await setNotificationEmail({ userId: 'eve' }, { videoId: 'v1', type: 'video_guest_comment', enabled: true })).toEqual({ ok: false, error: 'not_found' })
    await says('Hello')
    await sweep()
    expect(to()).toEqual(['dana@x.co'])
    must(await turn(sam, 'video_guest_comment', true))
    await says('Again')
    await sweep()
    expect(to()).toEqual(['dana@x.co', 'dana@x.co', 'sam@x.co'])
  })

  it('leaves out who left, who has no confirmed address, and who does not have the feature', async () => {
    await says('Hello')
    sql(`DELETE FROM brand_member WHERE user_id = 'sam'`)
    sql(`INSERT INTO brand_member (brand_id, user_id, role) VALUES ('b1', 'eve', 'member')`)
    sql(`UPDATE user SET email_verified = 0 WHERE id = 'eve'`)
    await sweep()
    expect(to()).toEqual(['dana@x.co'])
    Object.assign(env, { VIDEO_EDITING_ENABLED: 'false' })
    vi.mocked(getServerPostHog).mockReturnValue({ evaluateFlags: async (id: string) => ({ getFlag: () => id === 'sam' }) } as never)
    expect(await getNotificationSettings(dana, { videoId: 'v1' })).toEqual({ ok: false, error: 'not_found' })
  })

  it('is for one video, and the others stay on', async () => {
    sql(`
      INSERT INTO video (id, brand_id, slug, title) VALUES ('v2', 'b1', 'teaser', 'Teaser');
      INSERT INTO video_draft (id, video_id, file_name, content_type, size_bytes, status, object_key, version_number) VALUES ('d3', 'v2', '1.mp4', 'video/mp4', 4, 'ready', 'k3', 1);
      INSERT INTO video_share (video_id, token, access) VALUES ('v2', 'tok2', 'link');
    `)
    must(await turn(dana, 'video_guest_comment', false))
    expect(must(await getNotificationSettings(dana, { videoId: 'v2' })).emails[0]).toEqual({ type: 'video_guest_comment', enabled: true })
    await says('Hello')
    must(await postSharedComment(priya, { link: 'tok2', draftId: 'd3', timeMs: null, body: 'Nice' }))
    await sweep()
    expect(emails.filter((email) => email.to === 'dana@x.co').map((email) => email.subject)).toEqual(['Priya commented on “Teaser”'])
    expect(emails.filter((email) => email.to === 'sam@x.co')).toHaveLength(2)
  })

  it('forgets the choices of someone who leaves', async () => {
    must(await turn(sam, 'video_guest_comment', false))
    sql(`DELETE FROM brand_member WHERE user_id = 'sam'`)
    expect(rows('SELECT * FROM notification_email')).toEqual([])
  })
})

describe('asking for access', () => {
  const ask = async (viewer = priya) => {
    must(await askForVideoAccess(viewer, { link: 'tok', message: 'I edit the sponsor cut.' }))
    await settled()
  }
  beforeEach(() => sql(`UPDATE video_share SET access = 'invited'`))

  it('tells the owners and admins at once, and the answer goes to who asked', async () => {
    await ask()
    await ask()
    expect(emails).toMatchObject([{ to: 'dana@x.co', replyTo: 'priya@guest.co', subject: 'Priya asks to see “Launch day”' }])
    expect(emails[0].text).toContain('Priya (priya@guest.co):\nI edit the sponsor cut.')
    await sweep()
    expect(emails).toHaveLength(1)
  })

  it('tells them again when someone was let in, taken out, and asks again', async () => {
    await ask()
    must(await addVideoPeople(dana, { videoId: 'v1', emails: ['priya@guest.co'], role: 'view' }))
    sql('DELETE FROM video_share_person')
    emails.length = 0
    await new Promise((resolve) => setTimeout(resolve, 2))
    await ask()
    expect(emails.map((email) => email.subject)).toEqual(['Priya asks to see “Launch day”'])
  })

  it('tells once of a new request while the email about an answered one is waiting', async () => {
    sendEmail.mockRejectedValueOnce(new Error('down'))
    await ask()
    must(await addVideoPeople(dana, { videoId: 'v1', emails: ['priya@guest.co'], role: 'view' }))
    sql('DELETE FROM video_share_person')
    emails.length = 0
    await new Promise((resolve) => setTimeout(resolve, 2))
    await ask()
    await sweep()
    expect(emails.map((email) => email.subject)).toEqual(['Priya asks to see “Launch day”'])
  })

  it('says nothing about a request that was answered before a second try', async () => {
    sendEmail.mockRejectedValueOnce(new Error('down'))
    await ask()
    sql(`UPDATE video_access_request SET declined_at = 1`)
    await sweep()
    expect(emails).toEqual([])
  })
})

describe('sending', () => {
  it('tries again only for whom it failed, later each time, and gives up', async () => {
    await says('Hello')
    sendEmail.mockImplementation(async (email) => {
      if (email.to === 'sam@x.co') throw new Error('down')
      emails.push(email)
    })
    let at = 6
    for (const wait of [5, 10, 20, 40, 80, 160, 320]) {
      await sweep(at)
      await sweep(at + wait - 1)
      at += wait
    }
    await sweep(at)
    await sweep(at + 5000)
    expect(to()).toEqual(['dana@x.co'])
    expect(sendEmail).toHaveBeenCalledTimes(1 + 8)
  })

  it('holds up nobody else, and waits with what comes later', async () => {
    await says('First')
    sendEmail.mockRejectedValueOnce(new Error('down')).mockRejectedValueOnce(new Error('down'))
    await sweep()
    await says('Second')
    // The retry is of the first alone. The second still waits for others.
    await sendNotifications({ now: Date.now() + 11 * MINUTE })
    expect(emails.filter((email) => email.text.includes('First'))).toHaveLength(2)
    for (const { text } of emails) expect(text.includes('First') && text.includes('Second')).toBe(false)
  })

  it('waits for an answer about the flag, and takes a no for one', async () => {
    await says('Hello')
    Object.assign(env, { VIDEO_EDITING_ENABLED: 'false' })
    const flags: Record<string, boolean | undefined> = { dana: undefined, sam: false }
    vi.mocked(getServerPostHog).mockReturnValue({ evaluateFlags: async (id: string) => ({ getFlag: () => flags[id] }) } as never)
    await sweep()
    expect(emails).toEqual([])
    Object.assign(flags, { dana: true, sam: true })
    await sweep(12)
    expect(to()).toEqual(['dana@x.co'])
  })

  it('doesn’t send to someone who is taken out of the team while it asks about the flag', async () => {
    await says('Hello')
    Object.assign(env, { VIDEO_EDITING_ENABLED: 'false' })
    vi.mocked(getServerPostHog).mockReturnValue({
      evaluateFlags: async () => {
        sql(`DELETE FROM brand_member WHERE user_id = 'sam'`)
        return { getFlag: () => true }
      },
    } as never)
    await sweep()
    expect(to()).toEqual(['dana@x.co'])
  })

  it('waits longer each time when its words can’t be read', async () => {
    await says('Hello')
    sql('ALTER TABLE profile RENAME TO gone')
    await sweep()
    sql('ALTER TABLE gone RENAME TO profile')
    await sweep(8)
    expect(emails).toEqual([])
    await sweep(12)
    expect(emails).toHaveLength(2)
  })

  it('sends once when two runs meet', async () => {
    await says('Hello')
    await Promise.all([sweep(), sweep(), sweep()])
    await sweep(12)
    expect(to()).toEqual(['dana@x.co', 'sam@x.co'])
  })

  it('is tried again when a run stopped halfway', async () => {
    await says('Hello')
    sendEmail.mockImplementation(() => new Promise(() => {}))
    void sweep()
    await vi.waitFor(() => expect(sendEmail).toHaveBeenCalledTimes(2))
    sendEmail.mockImplementation(async (email) => void emails.push(email))
    await sweep(8)
    expect(emails).toEqual([])
    await sweep(12)
    expect(emails).toHaveLength(2)
  })

  it('cleans up after a week, and after a team that is gone', async () => {
    await says('Hello')
    await sweep()
    await sweep(8 * 24 * 60)
    expect([...rows('SELECT * FROM notification_event'), ...rows('SELECT * FROM notification_delivery')]).toEqual([])
    await says('Again')
    sendEmail.mockRejectedValue(new Error('down'))
    await sweep()
    sql(`DELETE FROM brand WHERE id = 'b1'`)
    await sweep(12)
    expect(rows('SELECT * FROM notification_delivery')).toEqual([])
  })
})
