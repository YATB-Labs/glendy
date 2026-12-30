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

const { emailReplies, stopReplyEmails, stopReplyEmailsInput } = await import('./reply-emails')

type Email = { to: string; replyTo?: string; subject: string; text: string; html: string }
const emails: Email[] = []
const sendEmail = vi.fn<(email: Email) => Promise<void>>()
Object.assign(env, { EMAIL_FROM: 'hi@glendy.test', EMAIL: { send: sendEmail }, TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'), BETTER_AUTH_URL: 'https://glendy.test' })

const MINUTE = 60_000
const NOW = Date.now()
const sql = (statement: string) => harness.current.sqlite.exec(statement)
let made = 0

/** A comment as the operations save it: Priya's on version 2, unless told otherwise, `minutesAgo` before NOW. */
function write(id: string, by: string, minutesAgo: number, more: { parent?: string; guest?: boolean; teamOnly?: boolean; agent?: string; body?: string; draft?: string; at?: number; momentDraft?: string } = {}) {
  const row = { id, draft_id: more.draft ?? 'd2', parent_id: more.parent ?? null, author_user_id: by, from_guest: more.guest ? 1 : 0, team_only: more.teamOnly ? 1 : 0, agent: more.agent ?? null, body: more.body ?? `Words of ${id}`, time_ms: more.at ?? null, moment_draft_id: more.momentDraft ?? null, created_at: NOW - minutesAgo * MINUTE + made++ }
  harness.current.sqlite.prepare(`INSERT INTO video_comment (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map(() => '?').join(', ')})`).run(...Object.values(row))
}
const asked = (minutesAgo = 60) => write('q', 'priya', minutesAgo, { guest: true, body: 'Longer price card?', at: 4000 })
const answered = (minutesAgo = 10, more: Parameters<typeof write>[3] = {}) => write('a', 'dana', minutesAgo, { parent: 'q', body: 'Six seconds now.', ...more })
const sweep = (minutesLater = 0) => emailReplies(NOW + minutesLater * MINUTE)
const to = () => emails.map((email) => email.to)

beforeEach(() => {
  Object.assign(env, { VIDEO_EDITING_ENABLED: 'true' })
  emails.length = 0
  made = 0
  sendEmail.mockReset().mockImplementation(async (email) => void emails.push(email))
  harness.current = migratedDrizzle()
  sql(`
    INSERT INTO user (id, name, email, email_verified) VALUES
      ('dana', 'Dana', 'dana@x.co', 1), ('sam', 'sam@x.co', 'sam@x.co', 1), ('priya', 'Priya', 'Priya@guest.co', 1), ('eve', 'Eve', 'eve@y.co', 1);
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'dana', 'Dana Films');
    INSERT INTO brand_member (brand_id, user_id, role) VALUES ('b1', 'sam', 'member');
    INSERT INTO video (id, brand_id, slug, title) VALUES ('v1', 'b1', 'launch', 'Launch day');
    INSERT INTO video_draft (id, video_id, file_name, content_type, size_bytes, status, object_key, version_number) VALUES
      ('d1', 'v1', '1.mp4', 'video/mp4', 4, 'ready', 'k1', 1), ('d2', 'v1', '2.mp4', 'video/mp4', 4, 'ready', 'k2', 2);
    INSERT INTO video_share (video_id, token, access) VALUES ('v1', 'tok', 'link');
  `)
})

describe('the email about a reply', () => {
  it('goes once to the guest, with their words, the answer, and the moment', async () => {
    asked()
    answered()
    await sweep()
    await sweep(5)
    expect(to()).toEqual(['Priya@guest.co'])
    const [{ subject, text, html, replyTo }] = emails
    expect(subject).toBe('New reply from Dana on “Launch day”')
    for (const body of [text, html]) for (const words of ['Longer price card?', 'Six seconds now.', 'Watch version 2 from 0:04']) expect(body).toContain(words)
    expect(text).toContain('https://glendy.test/watch?link=tok&v=2&t=4\n')
    // The page never shows an address of the team's, so neither does this.
    expect(replyTo).toBeUndefined()
    expect(text + html).not.toContain('dana@x.co')
  })

  it('waits a few minutes, and then tells them of every reply at once', async () => {
    asked()
    write('q2', 'priya', 50, { guest: true, body: 'And the music?' })
    answered(4)
    write('a2', 'sam', 1, { parent: 'q2', body: 'It is new.' })
    await sweep()
    expect(emails).toEqual([])
    await sweep(2)
    expect(emails).toHaveLength(1)
    expect(emails[0].subject).toBe('2 new replies on “Launch day”')
    expect(emails[0].text).toContain('You wrote:\nLonger price card?\n\nDana replied:\nSix seconds now.')
    // Sam has no name but an email address.
    expect(emails[0].text).toContain('You wrote:\nAnd the music?\n\nSomeone at Dana Films replied:\nIt is new.')
    expect(emails[0].text).toContain('Watch the video: https://glendy.test/watch?link=tok\n')
  })

  it('goes to each guest who wrote in the thread before the reply, with what they wrote last', async () => {
    asked()
    write('e', 'eve', 30, { parent: 'q', guest: true, body: 'I agree.' })
    write('q3', 'priya', 20, { parent: 'q', guest: true, body: 'Five would do.' })
    answered()
    await sweep()
    expect(to().sort()).toEqual(['Priya@guest.co', 'eve@y.co'])
    expect(emails.find((email) => email.to === 'eve@y.co')!.text).toContain('You wrote:\nI agree.')
    expect(emails.find((email) => email.to === 'Priya@guest.co')!.text).toContain('You wrote:\nFive would do.')
  })

  it('leaves out someone who joined the thread after it', async () => {
    asked()
    answered()
    write('e', 'eve', 8, { parent: 'q', guest: true })
    await sweep()
    expect(to()).toEqual(['Priya@guest.co'])
  })

  it.each<[string, () => void]>([
    ['is for the team only', () => answered(10, { teamOnly: true })],
    ['is an agent’s that nobody sent', () => answered(10, { agent: 'Claude', teamOnly: true })],
    ['is from another guest', () => write('e', 'eve', 10, { parent: 'q', guest: true })],
    ['is from themselves', () => write('a', 'priya', 10, { parent: 'q' })],
    ['is in a thread that is for the team only', () => (answered(), sql(`UPDATE video_comment SET team_only = 1 WHERE id = 'q'`))],
    ['is over a day old', () => answered(25 * 60)],
    ['was deleted', () => (answered(), sql(`DELETE FROM video_comment WHERE id = 'a'`))],
    ['is on a version whose file is gone', () => (answered(), sql(`UPDATE video_draft SET status = 'uploading' WHERE id = 'd2'`))],
  ])('never goes when the reply %s', async (_, happens) => {
    asked(30 * 60)
    happens()
    await sweep()
    expect(emails).toEqual([])
  })

  it.each([
    ['the video is team only', `UPDATE video_share SET access = 'team'`],
    ['the link is off', `UPDATE video_share SET off_at = 1`],
    ['only invited people can open it', `UPDATE video_share SET access = 'invited'`],
    ['their email is no longer verified', `UPDATE user SET email_verified = 0 WHERE id = 'priya'`],
    ['they joined the team', `INSERT INTO brand_member (brand_id, user_id, role) VALUES ('b1', 'priya', 'member')`],
    // The new link is for those the team gives it to, and not for someone whose comment was on its way as it changed.
    ['the link was replaced as they wrote', `UPDATE video_share SET token = 'new', replaced_at = ${NOW - 60.5 * MINUTE}`],
    ['the link was replaced after they last wrote', `UPDATE video_share SET token = 'new', replaced_at = ${NOW - 30 * MINUTE}`],
  ])('never goes when %s', async (_, change) => {
    asked()
    answered()
    sql(change)
    await sweep()
    expect(emails).toEqual([])
  })

  it('goes after a new link to someone who was added, or who has written through it', async () => {
    asked()
    write('e', 'eve', 55, { parent: 'q', guest: true })
    sql(`UPDATE video_share SET token = 'new', replaced_at = ${NOW - 30 * MINUTE}; INSERT INTO video_share_person (video_id, email, role) VALUES ('v1', 'priya@guest.co', 'comment')`)
    answered()
    await sweep()
    expect(to()).toEqual(['Priya@guest.co'])
    expect(emails[0].text).toContain('link=new')
    write('e2', 'eve', 0, { guest: true })
    await sweep(1)
    expect(to()).toEqual(['Priya@guest.co', 'eve@y.co'])
  })

  it('is about what the page shows as it goes out, not when it was looked up', async () => {
    asked()
    answered()
    write('a2', 'dana', 9, { parent: 'q', body: 'Not for you.' })
    // The feature is asked about after the lookup, just before the page is read.
    const flag = vi.fn(() => (sql(`UPDATE video_comment SET team_only = 1 WHERE id = 'a2'`), 'true'))
    Object.defineProperty(env, 'VIDEO_EDITING_ENABLED', { get: flag, set() {}, configurable: true })
    await sweep()
    Object.defineProperty(env, 'VIDEO_EDITING_ENABLED', { value: 'true', writable: true, configurable: true })
    expect(flag).toHaveBeenCalled()
    expect(emails.map((email) => email.subject)).toEqual(['New reply from Dana on “Launch day”'])
    expect(emails[0].text).not.toContain('Not for you.')
  })

  it('is tried again when it failed, and does not hold up the others', async () => {
    asked()
    write('e', 'eve', 30, { parent: 'q', guest: true })
    answered()
    sendEmail.mockRejectedValueOnce(new Error('down'))
    await sweep()
    expect(emails).toHaveLength(1)
    await sweep(5)
    await sweep(10)
    expect(to().sort()).toEqual(['Priya@guest.co', 'eve@y.co'])
  })

  it('holds up nobody else while it is slow', async () => {
    asked()
    write('e', 'eve', 30, { parent: 'q', guest: true })
    answered()
    let finish = () => {}
    sendEmail.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)))
    const running = sweep()
    await vi.waitFor(() => expect(emails).toHaveLength(1))
    finish()
    await running
  })

  it('is one for any number of replies, also after it failed', async () => {
    asked()
    for (let i = 0; i < 120; i++) write(`a${i}`, 'dana', 10, { parent: 'q', body: `Answer ${i}.` })
    sendEmail.mockRejectedValueOnce(new Error('down'))
    await sweep()
    await sweep(5)
    await sweep(10)
    expect(emails).toHaveLength(1)
    expect(emails[0].subject).toBe('120 new replies on “Launch day”')
    expect(emails[0].text).toContain('Answer 9.\n\nAnd 110 more.')
  })

  /** 59 others write in the thread, besides Priya. */
  const crowd = () => {
    for (let i = 0; i < 59; i++) {
      sql(`INSERT INTO user (id, name, email, email_verified) VALUES ('g${i}', 'G', 'g${i}@guest.co', 1)`)
      write(`g${i}`, `g${i}`, 30, { parent: 'q', guest: true })
    }
  }

  it('is not held up by guests who lost access', async () => {
    asked()
    crowd()
    answered(20)
    sql(`UPDATE video_share SET access = 'invited'; INSERT INTO video_share_person (video_id, email, role) VALUES ('v1', 'g58@guest.co', 'comment')`)
    await sweep()
    expect(to()).toEqual(['g58@guest.co'])
  })

  it('goes to 50 guests a run, and to the others with the next', async () => {
    asked()
    crowd()
    answered()
    await sweep()
    expect(emails).toHaveLength(50)
    await sweep(5)
    expect(new Set(to()).size).toBe(60)
    expect(emails).toHaveLength(60)
  })

  it('says how to answer only to someone who can', async () => {
    asked()
    answered()
    sql(`UPDATE video_share SET link_role = 'view'`)
    await sweep()
    expect(emails[0].text).not.toContain('To answer')
  })

  it('goes once when two runs overlap', async () => {
    asked()
    answered()
    await Promise.all([sweep(), sweep()])
    expect(emails).toHaveLength(1)
  })

  it('opens the moment the reply names, and none in a version the link does not show', async () => {
    write('q', 'priya', 60, { guest: true, draft: 'd1', at: 4000 })
    answered(10, { draft: 'd1', at: 7900, momentDraft: 'd2' })
    await sweep()
    expect(emails[0].text).toContain('Watch version 2 from 0:07: https://glendy.test/watch?link=tok&v=2&t=7\n')
    write('a2', 'dana', 10, { parent: 'q', draft: 'd1' })
    await sweep()
    expect(emails[1].text).toContain('Watch the video: https://glendy.test/watch?link=tok\n')
  })

  it('makes no link or markup of what someone typed, and stays short', async () => {
    asked()
    answered(10, { body: `See https://evil.com <b>now</b> ${'🎬'.repeat(2000)}` })
    sql(`UPDATE video SET title = 'evil.com <i>'; UPDATE user SET name = 'www.evil.com' WHERE id = 'dana'`)
    await sweep()
    const { subject, text, html } = emails[0]
    for (const part of [subject, text, html]) expect(part).not.toMatch(/evil\.com|:\/\/evil/)
    expect(html).not.toMatch(/<b>|<i>/)
    expect(text.length).toBeLessThan(2500)
    expect(text).toContain('🎬…')
  })
})

describe('"Stop these emails"', () => {
  const stopLink = () => stopReplyEmailsInput.parse({ ...Object.fromEntries(new URL(/Stop these emails: (\S+)/.exec(emails[0].text)![1]).searchParams), expires: Number(/expires=(\d+)/.exec(emails[0].text)![1]) })

  it('stops them for that person and that video', async () => {
    asked()
    write('e', 'eve', 30, { parent: 'q', guest: true })
    answered()
    sendEmail.mockImplementation(async (email) => void (email.to === 'Priya@guest.co' && emails.push(email)))
    await sweep()
    const link = stopLink()
    expect(await stopReplyEmails(link)).toEqual({ ok: true })
    expect(await stopReplyEmails(link)).toEqual({ ok: true })
    emails.length = 0
    sendEmail.mockImplementation(async (email) => void emails.push(email))
    write('a2', 'dana', 9, { parent: 'q' })
    await sweep()
    expect(to()).toEqual(['eve@y.co'])
  })

  it('works only as it was sent, and changes nothing once the video is gone', async () => {
    asked()
    answered()
    await sweep()
    const link = stopLink()
    for (const changed of [{ user: 'eve' }, { video: 'v2' }, { expires: link.expires + 1 }, { sig: '' }]) expect(await stopReplyEmails({ ...link, ...changed })).toEqual({ ok: false, error: 'invalid_link' })
    sql(`DELETE FROM video WHERE id = 'v1'`)
    expect(await stopReplyEmails(link)).toEqual({ ok: true })
    expect(harness.current.sqlite.prepare('SELECT * FROM video_reply_email_stop').all()).toEqual([])
  })
})
