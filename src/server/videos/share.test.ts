import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { safeNextPath } from '#/lib/oauth-redirect'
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

const share = await import('./share')
const comments = await import('./comments')
const { getVideo } = await import('./videos')
const { acceptInvite } = await import('#/server/team/invites')
const { getServerPostHog } = await import('#/server/posthog')

const dana = { userId: 'dana' }
const sam = { userId: 'sam' }
const priya = { userId: 'priya' }
const eve = { userId: 'eve' }
const NOT_FOUND = { ok: false, error: 'not_found' }
const NO_ACCESS = { ok: false, error: 'no_access' }

type Email = { to: string; replyTo: string; subject: string; text: string; html: string }
const emails: Email[] = []
const sendEmail = vi.fn<(email: Email) => Promise<void>>()

Object.assign(env, {
  EMAIL_FROM: 'hi@glendy.test',
  EMAIL: { send: sendEmail },
  TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
  BETTER_AUTH_URL: 'https://glendy.test',
  MEDIA: { get: async (key: string) => ({ size: 4, httpMetadata: {}, body: new Response(key).body }) },
})

beforeEach(() => {
  Object.assign(env, { VIDEO_EDITING_ENABLED: 'true' })
  emails.length = 0
  sendEmail.mockReset().mockImplementation(async (email) => void emails.push(email))
  harness.current = migratedDrizzle()
  // Dana owns the brand and Sam is a member. Priya's address is written with a capital, and Mal never verified hers.
  harness.current.sqlite.exec(`
    INSERT INTO user (id, name, email, email_verified) VALUES
      ('dana', 'Dana', 'dana@x.co', 1), ('sam', 'Sam', 'sam@x.co', 1), ('priya', 'Priya', 'Priya@guest.co', 1), ('eve', 'Eve', 'eve@y.co', 1), ('mal', 'Mal', 'mal@guest.co', 0);
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'dana', 'Dana Films');
    INSERT INTO brand_member (brand_id, user_id, role) VALUES ('b1', 'sam', 'member');
    INSERT INTO video (id, brand_id, slug, title, description) VALUES ('v1', 'b1', 'launch', 'Launch day', 'Budget 4000'), ('v2', 'b1', 'other', 'Other', NULL);
    INSERT INTO video_draft (id, video_id, file_name, content_type, size_bytes, status, object_key, version_number, change_note, poster_key) VALUES
      ('d1', 'v1', 'final FINAL.mp4', 'video/mp4', 4, 'ready', 'k1', 1, 'Client hated it', 'k1.poster.jpg'),
      ('d2', 'v1', 'cut-2.mp4', 'video/mp4', 4, 'ready', 'k2', 2, NULL, NULL),
      ('d3', 'v1', 'cut-3.mp4', 'video/mp4', 4, 'uploading', 'k3', 3, NULL, NULL),
      ('o1', 'v2', 'o.mp4', 'video/mp4', 4, 'ready', 'k4', 1, NULL, NULL);
  `)
})

type Result = { ok: true } | { ok: false; error: string }
function must<T extends Result>(result: T) {
  if (!result.ok) throw new Error(result.error)
  return result as Extract<T, { ok: true }>
}
const linkOf = (sharing: { url: string }) => new URL(sharing.url).searchParams.get('link')!
const update = (input: Partial<Parameters<typeof share.updateVideoSharing>[1]>) => share.updateVideoSharing(dana, share.updateVideoSharingInput.parse({ videoId: 'v1', ...input }))
const add = (emails: string[], role?: 'view' | 'comment') => share.addVideoPeople(dana, share.addVideoPeopleInput.parse({ videoId: 'v1', emails, role }))
const newLink = async () => linkOf(must(await share.getVideoSharing(dana, { videoId: 'v1' })).sharing)
const open = (viewer: { userId: string } | null, link: string) => share.openSharedVideo(viewer, { link })
const file = async (viewer: { userId: string } | null, link: string, draftId: string, query = '', part?: 'poster') =>
  share.serveSharedDraft(viewer, link, draftId, new Request(`https://glendy.test/f?link=${link}${query}`), part)

/** Adds Bob while someone else makes a change, after the add has read who gets in and just before it writes. */
async function addDuring(change: string) {
  const { db, sqlite } = harness.current
  const batch = db.batch.bind(db)
  const spy = vi.spyOn(db, 'batch')
  // The first batch reads who has access, and the second writes.
  spy.mockImplementationOnce(batch).mockImplementationOnce((queries) => (sqlite.exec(change), batch(queries)))
  const added = must(await add(['bob@guest.co']))
  spy.mockRestore()
  return added
}

describe('who a link lets in', () => {
  it('is the team only until someone shares the video', async () => {
    const link = await newLink()
    expect(must(await open(sam, link)).video).toMatchObject({ team: { access: 'team', linkOff: false, videoId: 'v1' }, role: 'comment', title: 'Launch day' })
    for (const viewer of [null, eve, priya]) expect(await open(viewer, link)).toMatchObject(NO_ACCESS)
  })

  it('is also the people added, by their verified email whatever its case', async () => {
    const link = await newLink()
    const added = must(await add([' PRIYA@guest.co ', 'mal@guest.co', 'sam@x.co'], 'view'))
    expect(added).toMatchObject({ alreadyOnTeam: ['sam@x.co'], sharing: { access: 'invited', people: [{ email: 'mal@guest.co' }, { email: 'priya@guest.co', role: 'view' }] } })
    expect(must(await open(priya, link)).video).toMatchObject({ team: null, role: 'view' })
    for (const viewer of [null, eve, { userId: 'mal' }]) expect(await open(viewer, link)).toMatchObject(NO_ACCESS)

    must(await share.removeVideoPerson(dana, share.removeVideoPersonInput.parse({ videoId: 'v1', email: 'Priya@guest.co' })))
    expect(await open(priya, link)).toMatchObject(NO_ACCESS)
  })

  it('is anyone while access is link, and a person added keeps the higher role', async () => {
    const link = await newLink()
    must(await add(['priya@guest.co'], 'comment'))
    must(await update({ access: 'link', linkRole: 'view' }))
    expect(must(await open(null, link)).video.role).toBe('view')
    expect(must(await open(priya, link)).video.role).toBe('comment')
    must(await update({ linkRole: 'comment' }))
    must(await add(['priya@guest.co'], 'view'))
    expect(must(await open(priya, link)).video.role).toBe('comment')
  })

  it('is by the role they have now, which changes without an email or opening a closed video', async () => {
    const link = linkOf(must(await add(['priya@guest.co', 'bob@guest.co'])).sharing)
    must(await update({ access: 'team' }))
    emails.length = 0
    const set = (email: string) => share.setVideoPersonRole(sam, share.setVideoPersonRoleInput.parse({ videoId: 'v1', email, role: 'view' }))
    expect(must(await set('Priya@Guest.co')).sharing).toMatchObject({ access: 'team', people: [{ email: 'bob@guest.co', role: 'comment' }, { email: 'priya@guest.co', role: 'view' }] })
    expect(emails).toEqual([])
    must(await update({ access: 'invited' }))
    expect(must(await open(priya, link)).video.role).toBe('view')
    must(await share.removeVideoPerson(dana, { videoId: 'v1', email: 'priya@guest.co' }))
    expect(await set('priya@guest.co')).toEqual({ ok: false, error: 'not_added' })
    expect(await open(priya, link)).toMatchObject(NO_ACCESS)
  })

  it('tells the viewer who they are, also without a name', async () => {
    const link = await newLink()
    must(await update({ access: 'link' }))
    expect(must(await open(null, link)).video.you).toBeNull()
    expect(must(await open(priya, link)).video.you).toEqual({ name: 'Priya' })
    harness.current.sqlite.exec(`UPDATE user SET name = '' WHERE id = 'priya'`)
    expect(must(await open(priya, link)).video.you).toEqual({ name: null })
  })

  it('never comes back by surprise for someone added before the video was team only', async () => {
    const link = await newLink()
    must(await add(['priya@guest.co']))
    must(await update({ access: 'team' }))
    expect(await add(['bob@guest.co'])).toMatchObject({ ok: false, error: 'team_only', people: [{ email: 'priya@guest.co' }] })
    expect(await open(priya, link)).toMatchObject(NO_ACCESS)
    expect(must(await share.getVideoSharing(dana, { videoId: 'v1' })).sharing).toMatchObject({ access: 'team', people: [{ email: 'priya@guest.co' }] })
    // Only the people the creator said yes to: Mal was added after they were asked.
    const agreed = { videoId: 'v1', emails: ['bob@guest.co'], alsoLetIn: ['priya@guest.co'] }
    harness.current.sqlite.exec(`INSERT INTO video_share_person (video_id, email, role, invited_by_user_id, created_at, updated_at) VALUES ('v1', 'mal@guest.co', 'comment', 'dana', 0, 0)`)
    expect(await share.addVideoPeople(dana, agreed)).toMatchObject({ ok: false, error: 'team_only' })
    expect(await open(priya, link)).toMatchObject(NO_ACCESS)
    must(await share.removeVideoPerson(dana, { videoId: 'v1', email: 'mal@guest.co' }))
    expect(must(await share.addVideoPeople(dana, agreed)).sharing.access).toBe('invited')
    must(await open(priya, link))
    must(await share.removeVideoPerson(dana, { videoId: 'v1', email: 'bob@guest.co' }))
    must(await update({ access: 'team' }))
    // Adding Priya herself is no surprise.
    must(await add(['priya@guest.co']))
    must(await open(priya, link))
  })

  it('keeps what someone else chose while a person was being added', async () => {
    const link = await newLink()
    expect((await addDuring(`UPDATE video_share SET access = 'link'`)).sharing.access).toBe('link')
    must(await open(null, link))
    must(await update({ access: 'invited' }))
    must(await add(['priya@guest.co']))
    expect((await addDuring(`UPDATE video_share SET access = 'team'`)).sharing.access).toBe('team')
    expect(await open(priya, link)).toMatchObject(NO_ACCESS)
  })

  it('stays closed when someone else is added at the same time', async () => {
    const link = await newLink()
    const priyaToo = `INSERT INTO video_share_person (video_id, email, role, invited_by_user_id, created_at, updated_at) VALUES ('v1', 'priya@guest.co', 'comment', 'dana', 0, 0)`
    expect((await addDuring(priyaToo)).sharing.access).toBe('team')
    expect(await open(priya, link)).toMatchObject(NO_ACCESS)
  })

  it('leaves a link open to anyone when a person is added', async () => {
    must(await update({ access: 'link' }))
    expect(must(await add(['priya@guest.co'])).sharing.access).toBe('link')
  })

  it('closes for guests when it is off, and when access is taken back', async () => {
    const link = await newLink()
    must(await add(['priya@guest.co']))
    must(await update({ access: 'link', offAt: '2020-01-01T00:00:00Z' }))
    for (const viewer of [null, priya]) expect(await open(viewer, link)).toEqual({ ok: false, error: 'link_off' })
    expect(must(await open(sam, link)).video.team).toMatchObject({ access: 'link', linkOff: true })
    must(await update({ offAt: null }))
    must(await open(null, link))
    must(await update({ offAt: 'now' }))
    expect(await open(null, link)).toEqual({ ok: false, error: 'link_off' })
    must(await update({ access: 'team', offAt: null }))
    for (const viewer of [null, priya]) expect(await open(viewer, link)).toMatchObject(NO_ACCESS)
  })

  it('changes nothing for someone who has not seen what a teammate changed', async () => {
    const read = async () => must(await share.getVideoSharing(dana, { videoId: 'v1' })).sharing.changedAt.toISOString()
    must(await update({ access: 'invited', offAt: 'now' }))
    const changes = [
      () => update({ access: 'link' }),
      () => share.replaceVideoLink(dana, { videoId: 'v1' }),
      async () => (must(await update({ offAt: null })), must(await add(['priya@guest.co'])), update({ offAt: 'now' })),
    ]
    for (const change of changes) {
      const seen = await read()
      must(await change())
      expect(await update({ offAt: null, unchangedSince: seen })).toEqual({ ok: false, error: 'changed' })
      expect(await open(null, await newLink())).toEqual({ ok: false, error: 'link_off' })
    }
    const beforeAdd = await read()
    must(await update({ offAt: null, unchangedSince: beforeAdd }))
    const seen = await read()
    must(await add(['bob@guest.co']))
    expect(await update({ access: 'invited', unchangedSince: seen })).toEqual({ ok: false, error: 'changed' })
  })

  it('dies with a new link, and with the feature', async () => {
    const link = await newLink()
    must(await update({ access: 'link' }))
    const next = linkOf(must(await share.replaceVideoLink(dana, { videoId: 'v1' })).sharing)
    expect(next).not.toBe(link)
    expect(await open(null, link)).toEqual(NOT_FOUND)
    must(await open(null, next))
    Object.assign(env, { VIDEO_EDITING_ENABLED: 'false' })
    expect(await open(null, next)).toEqual(NOT_FOUND)
    expect((await file(null, next, 'd2')).status).toBe(404)
  })
})

describe('the invite email', () => {
  const invite = (to: string[], message?: string) => share.addVideoPeople(dana, share.addVideoPeopleInput.parse({ videoId: 'v1', emails: to, message }))
  const people = async () => must(await share.getVideoSharing(dana, { videoId: 'v1' })).sharing.people

  it('goes once to each person added, with the link, and never to the team', async () => {
    const link = await newLink()
    expect(must(await invite(['bob@guest.co', 'priya@guest.co', 'sam@x.co'], ' Is the ending right? ')).notEmailed).toEqual([])
    expect(emails.map((email) => email.to)).toEqual(['bob@guest.co', 'priya@guest.co'])
    expect(emails[0]).toMatchObject({ replyTo: 'dana@x.co', subject: 'Dana shared “Launch day” with you' })
    for (const body of [emails[0].text, emails[0].html]) {
      for (const words of [`https://glendy.test/watch?link=${link}`, 'Is the ending right?', 'dana@x.co', 'The link works for bob@guest.co.']) expect(body).toContain(words)
    }
    expect((await people()).every((person) => person.emailedAt)).toBe(true)
    must(await invite(['priya@guest.co']))
    must(await add(['bob@guest.co'], 'view'))
    expect(emails).toHaveLength(2)
  })

  it('goes out on the next try when it failed, and leaves the role alone', async () => {
    sendEmail.mockImplementation(async (email) => (email.to === 'priya@guest.co' ? Promise.reject(new Error('down')) : void emails.push(email)))
    expect(must(await add(['priya@guest.co', 'bob@guest.co'], 'view'))).toMatchObject({ notEmailed: [{ email: 'priya@guest.co', error: 'send_failed' }] })
    expect((await people()).map((person) => [person.email, person.emailedAt !== null])).toEqual([['bob@guest.co', true], ['priya@guest.co', false]])
    sendEmail.mockImplementation(async (email) => void emails.push(email))
    expect(must(await invite(['priya@guest.co'])).notEmailed).toEqual([])
    expect(emails.map((email) => email.to)).toEqual(['bob@guest.co', 'priya@guest.co'])
    expect((await people()).map((person) => person.role)).toEqual(['view', 'view'])
  })

  it('can go out again after the link was replaced, with the new one', async () => {
    must(await invite(['priya@guest.co']))
    const next = linkOf(must(await share.replaceVideoLink(dana, { videoId: 'v1' })).sharing)
    expect((await people())[0].emailedAt).toBeNull()
    const again = () => share.addVideoPeople(dana, { videoId: 'v1', emails: ['priya@guest.co'], onlyEmail: true })
    expect(must(await again()).notEmailed).toEqual([])
    expect(emails[1].text).toContain(next)

    // It gives nobody back what someone else took away.
    must(await share.replaceVideoLink(dana, { videoId: 'v1' }))
    const refused = { ok: true, notEmailed: [{ email: 'priya@guest.co', error: 'no_access' }] }
    must(await update({ access: 'team' }))
    expect(await again()).toMatchObject({ ...refused, sharing: { access: 'team' } })
    must(await update({ access: 'invited' }))
    must(await share.removeVideoPerson(dana, { videoId: 'v1', email: 'priya@guest.co' }))
    expect(await again()).toMatchObject({ ...refused, sharing: { people: [] } })
    expect(emails).toHaveLength(2)
  })

  it('never holds a link that would not open', async () => {
    must(await update({ offAt: 'now' }))
    expect(await invite(['priya@guest.co'])).toEqual({ ok: false, error: 'link_off' })
    expect(await people()).toEqual([])
    must(await update({ offAt: null }))
    for (const change of [`access = 'team'`, `access = 'invited', off_at = 1`]) {
      must(await update({ access: 'invited' }))
      const added = await addDuring(`UPDATE video_share SET ${change}`)
      expect(added).toMatchObject({ notEmailed: [{ email: 'bob@guest.co', error: 'no_access' }], sharing: { people: [{ email: 'bob@guest.co', emailedAt: null }] } })
      must(await update({ offAt: null }))
    }
    expect(emails).toEqual([])
  })

  it.each([
    ['the link is replaced', `UPDATE video_share SET token = 'new'`],
    ['the link is turned off', `UPDATE video_share SET off_at = 1`],
    ['the video is closed', `UPDATE video_share SET access = 'team'`],
    ['the next person is removed', `DELETE FROM video_share_person WHERE email = 'priya@guest.co'`],
  ])('stops for the people whose turn comes after %s', async (_, change) => {
    sendEmail.mockImplementationOnce(async (email) => {
      emails.push(email)
      harness.current.sqlite.exec(change)
    })
    expect(must(await invite(['bob@guest.co', 'priya@guest.co'])).notEmailed).toEqual([{ email: 'priya@guest.co', error: 'no_access' }])
    expect(emails.map((email) => email.to)).toEqual(['bob@guest.co'])
  })

  it('does not say it is for one address when anyone may open the link', async () => {
    must(await update({ access: 'link' }))
    must(await invite(['priya@guest.co']))
    expect(emails[0].text).not.toContain('The link works for')

    // Also when someone opens it to anyone while the emails go out.
    must(await update({ access: 'invited' }))
    sendEmail.mockImplementation(async (email) => {
      emails.push(email)
      must(await update({ access: 'link' }))
    })
    must(await invite(['bob@guest.co', 'mal@guest.co']))
    expect(emails.slice(1).map((email) => email.text.includes('The link works for'))).toEqual([true, false])
  })

  it('makes no link or markup of what someone typed', async () => {
    harness.current.sqlite.exec(`UPDATE video SET title = 'Reset at evil.com <b>'; UPDATE user SET name = 'www.evil.com' WHERE id = 'dana'`)
    must(await invite(['priya@guest.co'], 'Log in: https://evil.com/login <a href="//evil.com">now</a>'))
    const { subject, text, html } = emails[0]
    for (const part of [subject, text, html]) expect(part).not.toMatch(/evil\.com|:\/\/evil/)
    expect(html).not.toMatch(/<b>|<a href="\/\//)
  })

  it('stops at 50 a day also for calls at the same time', async () => {
    await Promise.all([0, 1, 2].map((call) => invite(Array.from({ length: 20 }, (_, i) => `p${call}-${i}@guest.co`))))
    expect(emails).toHaveLength(50)
  })

  it('stops at 3 a day to one address and 50 in all, also for someone removed and added again', async () => {
    const again = async () => {
      await share.removeVideoPerson(dana, { videoId: 'v1', email: 'priya@guest.co' })
      return must(await invite(['priya@guest.co'])).notEmailed
    }
    expect([await again(), await again(), await again(), await again()]).toEqual([[], [], [], [{ email: 'priya@guest.co', error: 'rate_limited' }]])
    const many = Array.from({ length: 50 }, (_, i) => `p${i}@guest.co`)
    const refused = [...must(await invite(many.slice(0, 20))).notEmailed, ...must(await invite(many.slice(20, 40))).notEmailed, ...must(await invite(many.slice(40))).notEmailed]
    expect(refused.map((one) => one.email)).toEqual(many.slice(47))
    // They have access, and a day later the email can go.
    expect((await people()).map((person) => person.email)).toContain('p49@guest.co')
    harness.current.sqlite.exec(`UPDATE video_invite_email SET created_at = created_at - 86400001`)
    expect(must(await invite(['p49@guest.co'])).notEmailed).toEqual([])
    expect(harness.current.sqlite.prepare('SELECT email FROM video_invite_email').all()).toEqual([{ email: 'p49@guest.co' }])
  })
})

describe('asking for access', () => {
  const ask = async (viewer: { userId: string } | null, link: string, words: { name?: string; message?: string } = {}) => {
    const result = await share.askForVideoAccess(viewer, share.askForVideoAccessInput.parse({ link, ...words }))
    await settled()
    return result
  }
  const sharingNow = async () => must(await share.getVideoSharing(dana, { videoId: 'v1' })).sharing
  const decline = (email: string) => share.declineVideoAccess(dana, share.declineVideoAccessInput.parse({ videoId: 'v1', email }))
  const waitingCount = async () => must(await getVideo(sam, { videoId: 'v1' })).accessRequestCount
  const sql = (statement: string) => harness.current.sqlite.exec(statement)

  it('shows the request to the team and emails its owner, once', async () => {
    const link = await newLink()
    expect(await open(null, link)).toEqual({ ok: false, error: 'no_access', you: null })
    expect(await open(priya, link)).toEqual({ ok: false, error: 'no_access', you: { asked: false, named: true } })
    expect(await ask(priya, link, { message: ' I edit the sponsor cut. ' })).toEqual({ ok: true })
    expect(await ask(priya, link, { message: 'Hello?' })).toEqual({ ok: true })
    expect(await open(priya, link)).toEqual({ ok: false, error: 'no_access', you: { asked: true, named: true } })
    expect((await sharingNow()).requests).toMatchObject([{ email: 'priya@guest.co', name: 'Priya', message: 'I edit the sponsor cut.' }])
    expect(await waitingCount()).toBe(1)
    expect(must(await getVideo({ ...sam, onlyVideoId: 'v1' }, { videoId: 'v1' })).accessRequestCount).toBe(0)
    expect(emails).toMatchObject([{ to: 'dana@x.co', replyTo: 'priya@guest.co', subject: 'Priya asks to see “Launch day”' }])
    const next = new URL(/https:\S+/.exec(emails[0].text)![0]).searchParams.get('next')
    expect(next).toBe('/videos/v1?share=1')
    expect(safeNextPath(next)).toBe(next)
  })

  it('emails only the owners and admins who can open video projects', async () => {
    const link = await newLink()
    sql(`UPDATE brand_member SET role = 'admin' WHERE user_id = 'sam'`)
    must(await ask(priya, link))
    expect(emails.map((email) => email.to).sort()).toEqual(['dana@x.co', 'sam@x.co'])
    emails.length = 0
    sql(`UPDATE brand_member SET role = 'member' WHERE user_id = 'sam'`)
    Object.assign(env, { VIDEO_EDITING_ENABLED: 'false' })
    vi.mocked(getServerPostHog).mockReturnValue({ evaluateFlags: async (id: string) => ({ getFlag: () => id === 'sam' }) } as never)
    must(await ask(eve, link))
    vi.mocked(getServerPostHog).mockReset()
    expect(emails).toEqual([])
    // Nobody is told, but the request waits.
    Object.assign(env, { VIDEO_EDITING_ENABLED: 'true' })
    expect(await sharingNow()).toMatchObject({ requests: [{ name: 'Priya' }, { name: 'Eve' }] })
  })

  it('needs a confirmed email, a name, and a link that is on', async () => {
    const link = await newLink()
    for (const viewer of [null, { userId: 'mal' }]) expect(await ask(viewer, link, { name: 'Mal' })).toEqual({ ok: false, error: 'signed_out' })
    sql(`UPDATE user SET name = '' WHERE id IN ('priya', 'eve')`)
    expect(await open(priya, link)).toMatchObject({ you: { named: false } })
    expect(await ask(priya, link)).toEqual({ ok: false, error: 'name_needed' })
    must(await ask(priya, link, { name: 'Priya Shah' }))
    // Someone who has a name keeps it.
    must(await ask(priya, link, { name: 'Someone Else' }))
    expect((await sharingNow()).requests).toMatchObject([{ name: 'Priya Shah' }])
    must(await update({ offAt: 'now' }))
    expect(await ask(eve, link, { name: 'Eve' })).toEqual({ ok: false, error: 'link_off' })
    expect(await ask(eve, 'nothing', { name: 'Eve' })).toEqual(NOT_FOUND)
    expect(emails).toHaveLength(1)
  })

  it('makes no link or markup of what they typed', async () => {
    const link = await newLink()
    sql(`UPDATE user SET name = 'Ann evil.com\nBcc: x' WHERE id = 'priya'`)
    must(await ask(priya, link, { message: 'See <b>https://evil.com</b>' }))
    expect(emails[0].subject).not.toMatch(/evil\.com|\n/)
    expect(emails[0].html).not.toMatch(/evil\.com|<b>/)
    expect(emails[0].html.match(/href=/g)).toHaveLength(2)
  })

  it('is answered by adding them, which emails them even if they were invited before', async () => {
    const link = await newLink()
    must(await add(['priya@guest.co']))
    must(await update({ access: 'team' }))
    must(await ask(priya, link))
    emails.length = 0
    const added = must(await add(['priya@guest.co']))
    expect(added).toMatchObject({ notEmailed: [], sharing: { access: 'invited', requests: [] } })
    expect(emails).toMatchObject([{ to: 'priya@guest.co', subject: 'Dana gave you access to “Launch day”' }])
    must(await open(priya, link))
    must(await add(['priya@guest.co']))
    expect(emails).toHaveLength(1)
  })

  it('still waits when someone closed the video while they were let in', async () => {
    const link = await newLink()
    sql(`INSERT INTO user (id, name, email, email_verified) VALUES ('bob', 'Bob', 'bob@guest.co', 1)`)
    must(await ask({ userId: 'bob' }, link))
    must(await update({ access: 'invited' }))
    const added = await addDuring(`UPDATE video_share SET access = 'team'`)
    expect(added).toMatchObject({ notEmailed: [{ email: 'bob@guest.co', error: 'no_access' }], sharing: { requests: [{ email: 'bob@guest.co' }] } })
    // Or turned the link off.
    must(await update({ access: 'invited' }))
    await addDuring(`UPDATE video_share SET off_at = cast(unixepoch('subsec') * 1000 AS integer)`)
    expect((await sharingNow()).requests).toHaveLength(1)
    must(await update({ access: 'team', offAt: null }))
    // Also when all that is asked is to email the link again.
    sql(`UPDATE video_share_person SET emailed_at = 1`)
    expect(must(await share.addVideoPeople(dana, { videoId: 'v1', emails: ['bob@guest.co'], onlyEmail: true })).notEmailed).toEqual([{ email: 'bob@guest.co', error: 'no_access' }])
  })

  it('is told nothing about a no, can not ask again, and can still be added later', async () => {
    const link = await newLink()
    must(await ask(priya, link))
    emails.length = 0
    expect(must(await decline('PRIYA@guest.co')).sharing.requests).toEqual([])
    must(await decline('priya@guest.co'))
    expect(await decline('eve@y.co')).toEqual({ ok: false, error: 'not_waiting' })
    expect(await share.declineVideoAccess(eve, { videoId: 'v1', email: 'priya@guest.co' })).toEqual(NOT_FOUND)
    expect(await ask(priya, link)).toEqual({ ok: true })
    expect(await open(priya, link)).toMatchObject({ you: { asked: true } })
    expect(await waitingCount()).toBe(0)
    expect(emails).toEqual([])
    must(await add(['priya@guest.co']))
    must(await open(priya, link))
    // A teammate whose window still shows the request is told.
    expect(await decline('priya@guest.co')).toEqual({ ok: false, error: 'not_waiting' })
  })

  it('is over once they join the team, and can be asked again after leaving it', async () => {
    const link = await newLink()
    must(await ask(eve, link))
    must(await ask(priya, link))
    sql(`INSERT INTO brand_invite (id, brand_id, email, role, token_hash, status, expires_at) VALUES ('i1', 'b1', 'eve@y.co', 'member', 'h', 'pending', ${Date.now() + 60_000})`)
    must(await acceptInvite(eve, { inviteId: 'i1' }))
    expect((await sharingNow()).requests).toMatchObject([{ email: 'priya@guest.co' }])
    sql(`DELETE FROM brand_member WHERE user_id = 'eve'`)
    expect(await open(eve, link)).toMatchObject({ you: { asked: false } })
    must(await ask(eve, link, { message: 'I left the team.' }))
    expect(await waitingCount()).toBe(2)
  })

  it('is not sent by someone who joins the team while they ask', async () => {
    const link = await newLink()
    const { db } = harness.current
    const insert = db.insert.bind(db)
    const spy = vi.spyOn(db, 'insert').mockImplementationOnce((table) => (sql(`INSERT INTO brand_member (brand_id, user_id, role) VALUES ('b1', 'eve', 'member')`), insert(table)))
    expect(await ask(eve, link)).toEqual({ ok: true })
    spy.mockRestore()
    expect(await waitingCount()).toBe(0)
    expect(emails).toEqual([])
  })

  it('stops at 50 that wait, also for requests at the same time', async () => {
    const link = await newLink()
    const crowd = Array.from({ length: 52 }, (_, i) => `g${i}`)
    sql(`INSERT INTO user (id, name, email, email_verified) VALUES ${crowd.map((id) => `('${id}', 'Guest', '${id}@guest.co', 1)`).join(', ')}`)
    const answers = await Promise.all(crowd.map((userId) => ask({ userId }, link)))
    expect(answers.filter((answer) => answer.ok)).toHaveLength(50)
    expect(answers.filter((answer) => !answer.ok)).toEqual(Array(2).fill({ ok: false, error: 'too_many' }))
    const first = crowd[answers.findIndex((answer) => answer.ok)]
    expect(await ask({ userId: first }, link)).toEqual({ ok: true })
    must(await decline(`${first}@guest.co`))
    must(await ask(priya, link))
  })
})

describe('what a guest gets', () => {
  it('is the newest cut that is here, and nothing the team wrote for itself', async () => {
    const link = await newLink()
    must(await update({ access: 'link' }))
    const { video } = must(await open(null, link))
    expect(video.drafts.map((draft) => draft.versionNumber)).toEqual([2])
    expect(JSON.stringify(video)).not.toMatch(/Budget|hated|FINAL|cut-|objectKey|k2/)
    must(await update({ showEarlierVersions: true }))
    expect(must(await open(null, link)).video.drafts.map((draft) => draft.versionNumber)).toEqual([2, 1])
  })

  it('is the files of those cuts, never kept by a browser', async () => {
    const link = await newLink()
    expect((await file(null, link, 'd2')).status).toBe(404)
    must(await update({ access: 'link' }))
    const served = await file(null, link, 'd2')
    expect([served.status, served.headers.get('cache-control'), await served.text()]).toEqual([200, 'private, no-store', 'k2'])
    // An earlier version, one not here yet, and another video's.
    for (const draft of ['d1', 'd3', 'o1']) expect((await file(null, link, draft)).status).toBe(404)
    expect((await file(null, link, 'd1', '', 'poster')).status).toBe(404)
    must(await update({ showEarlierVersions: true }))
    expect(await (await file(null, link, 'd1', '', 'poster')).text()).toBe('k1.poster.jpg')
    must(await update({ access: 'team' }))
    expect((await file(null, link, 'd2')).status).toBe(404)
  })

  it('is a download only when the team allows it, under a name that says nothing else', async () => {
    const link = await newLink()
    must(await update({ access: 'link', showEarlierVersions: true }))
    expect((await file(null, link, 'd1', '&download=1')).status).toBe(404)
    must(await update({ allowDownload: true }))
    const name = (await file(null, link, 'd1', '&download=1')).headers.get('content-disposition')
    expect(name).toContain('Launch day v1.mp4')
    expect(name).not.toContain('FINAL')
  })
})

describe('who changes it', () => {
  it('is anyone in the team, and nobody else', async () => {
    const all = (actor: typeof dana) =>
      Promise.all([
        share.getVideoSharing(actor, { videoId: 'v1' }),
        share.updateVideoSharing(actor, { videoId: 'v1', access: 'link' }),
        share.replaceVideoLink(actor, { videoId: 'v1' }),
        share.addVideoPeople(actor, { videoId: 'v1', emails: ['bob@guest.co'], role: 'view' }),
        share.setVideoPersonRole(actor, { videoId: 'v1', email: 'priya@guest.co', role: 'view' }),
        share.removeVideoPerson(actor, { videoId: 'v1', email: 'priya@guest.co' }),
      ])
    must(await add(['priya@guest.co']))
    expect(await all(eve)).toEqual(Array(6).fill(NOT_FOUND))
    // Being invited lets someone watch, not change who else may.
    expect(await all(priya)).toEqual(Array(6).fill(NOT_FOUND))
    expect(must(await share.getVideoSharing(dana, { videoId: 'v1' })).sharing).toMatchObject({ access: 'invited', people: [{ email: 'priya@guest.co', role: 'comment' }] })
    for (const result of await all(sam)) must(result)
  })
})

describe('comments', () => {
  const say = async (actor: Parameters<typeof comments.createVideoComment>[0], draftId: string, body: string, more: object = {}) =>
    must(await comments.createVideoComment(actor, comments.createVideoCommentInput.parse({ draftId, body, ...more })))
  const reply = async (actor: Parameters<typeof comments.createVideoCommentReply>[0], commentId: string, body: string, more: object = {}) =>
    must(await comments.createVideoCommentReply(actor, { commentId, body, ...more }))
  const seen = async (viewer: { userId: string } | null, link: string) => must(await open(viewer, link)).video.comments
  const everyone = { teamOnly: false }
  const claude = { ...dana, via: 'mcp' as const, client: { name: 'claude-code' } }

  it('stay with the team unless their author chooses everyone', async () => {
    const link = await newLink()
    must(await update({ access: 'link' }))
    const inside = await say(dana, 'd2', 'Client hates the logo')
    const { commentId } = await say(sam, 'd2', 'Is the price right?', { timeMs: 1000, ...everyone })
    await reply(dana, commentId, 'We lose money on it')
    await reply(dana, commentId, 'It is', everyone)
    // In a thread of the team's own, nobody can answer everyone by mistake.
    await reply(sam, inside.commentId, 'Same', everyone)
    for (const viewer of [null, priya, dana]) {
      expect(await seen(viewer, link)).toEqual([
        {
          id: commentId,
          body: 'Is the price right?',
          author: { name: 'Sam', you: false, guest: false },
          versionNumber: 2,
          timeMs: 1000,
          resolvedAt: null,
          createdAt: expect.any(Date) as Date,
          replies: [{ id: expect.any(String) as string, body: 'It is', author: { name: 'Dana', you: viewer === dana, guest: false }, moment: null, createdAt: expect.any(Date) as Date }],
        },
      ])
    }
    const team = must(await comments.listVideoComments(sam, { videoId: 'v1', status: 'all' })).comments
    expect(team.map((c) => [c.body, c.teamOnly, c.author.name, c.author.you])).toEqual([['Client hates the logo', true, 'Dana', false], ['Is the price right?', false, 'Sam', true]])
    expect(team[0].replies.map((r) => r.teamOnly)).toEqual([true])
  })

  it('stay with the team when an agent or the holder of a review key writes them, whatever they ask for', async () => {
    const link = await newLink()
    must(await update({ access: 'link' }))
    const { commentId } = await say(dana, 'd2', 'Too long?', everyone)
    for (const actor of [claude, { ...dana, onlyVideoId: 'v1' }]) {
      await say(actor, 'd2', 'Done', everyone)
      await reply(actor, commentId, 'Cut to 0:20', everyone)
    }
    expect(await seen(null, link)).toMatchObject([{ body: 'Too long?', replies: [] }])
  })

  it('show on versions whose file is here, with the moments of those the link opens', async () => {
    const link = await newLink()
    must(await update({ access: 'link' }))
    const { commentId } = await say(dana, 'd1', 'Too dark', { timeMs: 500, ...everyone })
    await reply(dana, commentId, 'Compare', { moment: { draftId: 'd1', timeMs: 600 }, ...everyone })
    await reply(dana, commentId, 'Brighter', { moment: { draftId: 'd2', timeMs: 700 }, ...everyone })
    await reply(dana, commentId, 'Soon', { moment: { draftId: 'd3', timeMs: 800 }, ...everyone })
    await say(dana, 'd3', 'Not up yet', everyone)
    await say(dana, 'o1', 'Another video', everyone)
    // By their words: replies saved in the same millisecond come in either order.
    const moments = async () => (await seen(null, link)).map((c) => [c.body, c.versionNumber, Object.fromEntries(c.replies.map((r) => [r.body, r.moment]))])
    expect(await moments()).toEqual([['Too dark', 1, { Compare: null, Brighter: { versionNumber: 2, timeMs: 700 }, Soon: null }]])
    must(await update({ showEarlierVersions: true }))
    expect(await moments()).toEqual([['Too dark', 1, { Compare: { versionNumber: 1, timeMs: 600 }, Brighter: { versionNumber: 2, timeMs: 700 }, Soon: null }]])
  })

  it('name their author by their profile, and never by an email address', async () => {
    const link = await newLink()
    must(await update({ access: 'link' }))
    harness.current.sqlite.exec(`UPDATE user SET name = 'sam@x.co' WHERE id = 'sam'; INSERT INTO profile (user_id, display_name, use_case) VALUES ('dana', 'Dana Reyes', 'creator'), ('sam', 'Sam <sam@x.co>', 'creator')`)
    await say(dana, 'd2', 'One', { timeMs: 1, ...everyone })
    await say(sam, 'd2', 'Two', { timeMs: 2, ...everyone })
    expect((await seen(null, link)).map((c) => c.author.name)).toEqual(['Dana Reyes', null])
  })

  it('can go back to the team with a retry, which only their author can make', async () => {
    const link = await newLink()
    must(await update({ access: 'link' }))
    const requestId = crypto.randomUUID()
    const { commentId } = await say(dana, 'd2', 'Oops', { requestId, ...everyone })
    await reply(sam, commentId, 'What?', everyone)
    expect(await comments.createVideoComment(sam, { draftId: 'd2', body: 'Sam was here', timeMs: null, requestId, ...everyone })).toEqual(NOT_FOUND)
    expect(await seen(null, link)).toMatchObject([{ body: 'Oops' }])
    expect((await say(dana, 'd2', 'Oops', { requestId })).thread).toMatchObject({ teamOnly: true, replies: [{ teamOnly: true }] })
    expect(await seen(null, link)).toEqual([])
  })

  it('tell the team’s page that the link is for others too, and not the holder of a review key', async () => {
    const shared = async (actor: Parameters<typeof getVideo>[0]) => must(await getVideo(actor, { videoId: 'v1' })).shared
    expect(await shared(dana)).toBe(false)
    await newLink()
    expect(await shared(dana)).toBe(false)
    must(await update({ access: 'invited' }))
    expect([await shared(dana), await shared({ ...dana, onlyVideoId: 'v1' })]).toEqual([true, false])
  })
})
