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

const share = await import('./share')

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
    for (const viewer of [null, eve, priya]) expect(await open(viewer, link)).toEqual(NO_ACCESS)
  })

  it('is also the people added, by their verified email whatever its case', async () => {
    const link = await newLink()
    const added = must(await add([' PRIYA@guest.co ', 'mal@guest.co', 'sam@x.co'], 'view'))
    expect(added).toMatchObject({ alreadyOnTeam: ['sam@x.co'], sharing: { access: 'invited', people: [{ email: 'mal@guest.co' }, { email: 'priya@guest.co', role: 'view' }] } })
    expect(must(await open(priya, link)).video).toMatchObject({ team: null, role: 'view' })
    for (const viewer of [null, eve, { userId: 'mal' }]) expect(await open(viewer, link)).toEqual(NO_ACCESS)

    must(await share.removeVideoPerson(dana, share.removeVideoPersonInput.parse({ videoId: 'v1', email: 'Priya@guest.co' })))
    expect(await open(priya, link)).toEqual(NO_ACCESS)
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

  it('never comes back by surprise for someone added before the video was team only', async () => {
    const link = await newLink()
    must(await add(['priya@guest.co']))
    must(await update({ access: 'team' }))
    expect(await add(['bob@guest.co'])).toMatchObject({ ok: false, error: 'team_only', people: [{ email: 'priya@guest.co' }] })
    expect(await open(priya, link)).toEqual(NO_ACCESS)
    expect(must(await share.getVideoSharing(dana, { videoId: 'v1' })).sharing).toMatchObject({ access: 'team', people: [{ email: 'priya@guest.co' }] })
    // Only the people the creator said yes to: Mal was added after they were asked.
    const agreed = { videoId: 'v1', emails: ['bob@guest.co'], alsoLetIn: ['priya@guest.co'] }
    harness.current.sqlite.exec(`INSERT INTO video_share_person (video_id, email, role, invited_by_user_id, created_at, updated_at) VALUES ('v1', 'mal@guest.co', 'comment', 'dana', 0, 0)`)
    expect(await share.addVideoPeople(dana, agreed)).toMatchObject({ ok: false, error: 'team_only' })
    expect(await open(priya, link)).toEqual(NO_ACCESS)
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
    expect(await open(priya, link)).toEqual(NO_ACCESS)
  })

  it('stays closed when someone else is added at the same time', async () => {
    const link = await newLink()
    const priyaToo = `INSERT INTO video_share_person (video_id, email, role, invited_by_user_id, created_at, updated_at) VALUES ('v1', 'priya@guest.co', 'comment', 'dana', 0, 0)`
    expect((await addDuring(priyaToo)).sharing.access).toBe('team')
    expect(await open(priya, link)).toEqual(NO_ACCESS)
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
    for (const viewer of [null, priya]) expect(await open(viewer, link)).toEqual(NO_ACCESS)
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
        share.removeVideoPerson(actor, { videoId: 'v1', email: 'priya@guest.co' }),
      ])
    must(await add(['priya@guest.co']))
    expect(await all(eve)).toEqual(Array(5).fill(NOT_FOUND))
    // Being invited lets someone watch, not change who else may.
    expect(await all(priya)).toEqual(Array(5).fill(NOT_FOUND))
    expect(must(await share.getVideoSharing(dana, { videoId: 'v1' })).sharing).toMatchObject({ access: 'invited', people: [{ email: 'priya@guest.co' }] })
    for (const result of await all(sam)) must(result)
  })
})
