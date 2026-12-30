// A video's link for people outside the team: who it lets in, and what they get (docs/design/video-sharing.md). Everyone
// in the team may change it, whatever their role. guestRole in #/lib/video-share holds the rule.
import { env } from 'cloudflare:workers'
import { and, asc, desc, eq, exists, isNotNull, isNull, lt, ne, notExists, or, sql } from 'drizzle-orm'
import { z } from 'zod'
import { MAX_INVITE_EMAILS } from '#/lib/team'
import { guestRole, linkOff, SHARE_ACCESS, SHARE_ROLES, watchPath, type ShareAccess, type ShareRole } from '#/lib/video-share'
import { requireBrand } from '#/server/brands'
import { db } from '#/server/db/client'
import { brand, brandMember, user, video, videoAccessRequest, videoDraft, videoShare, videoSharePerson } from '#/server/db/schema'
import { sendAccessRequestEmail } from '#/server/email'
import { flagEnabledForUser } from '#/server/feature-flags'
import { randomSecret } from '#/server/mcp/oauth'
import { actorRow, email, membersWith } from '#/server/team/invites'
import { askersAmong, requestsOf, waiting, waitingRequests } from './access-requests'
import { sharedComments, type SharedCommentThread } from './comments'
import { featureOn, fileResponse, isDownload, NO_COPY, notFound, posterResponse } from './files'
import { emailInvites } from './invites'
import { ownedVideo, videoIdInput, type VideoActor } from './videos'

const NOT_FOUND = { ok: false, error: 'not_found' } as const

/** For every write that can let more people in: always later than the last, so that `unchangedSince` misses none. */
const changedNow = () => sql`max(${Date.now()}, ${videoShare.updatedAt} + 1)`

/** The video's link, who it lets in and who asks to be. The first one to read it makes the link. */
async function sharingOf(videoId: string) {
  await db.insert(videoShare).values({ videoId, token: randomSecret() }).onConflictDoNothing({ target: videoShare.videoId })
  const [[share], people, [team]] = await db.batch([
    db.select().from(videoShare).where(eq(videoShare.videoId, videoId)),
    db
      .select({ email: videoSharePerson.email, role: videoSharePerson.role, addedAt: videoSharePerson.createdAt, emailedAt: videoSharePerson.emailedAt })
      .from(videoSharePerson)
      .where(eq(videoSharePerson.videoId, videoId))
      .orderBy(asc(videoSharePerson.createdAt), asc(videoSharePerson.email)),
    db
      .select({ name: brand.name, memberCount: db.$count(brandMember, eq(brandMember.brandId, brand.id)) })
      .from(video)
      .innerJoin(brand, eq(brand.id, video.brandId))
      .where(eq(video.id, videoId)),
  ])
  const requests = await waitingRequests(videoId)
  const { token, access, linkRole, offAt, allowDownload, showEarlierVersions, updatedAt: changedAt } = share
  return { videoId, url: new URL(watchPath(token), env.BETTER_AUTH_URL).toString(), access, linkRole, offAt, allowDownload, showEarlierVersions, changedAt, team, people, requests }
}
export type VideoSharing = Awaited<ReturnType<typeof sharingOf>>

export async function getVideoSharing(actor: VideoActor, { videoId }: z.infer<typeof videoIdInput>) {
  if (!(await ownedVideo(actor, videoId))) return NOT_FOUND
  return { ok: true, sharing: await sharingOf(videoId) } as const
}

export const updateVideoSharingInput = videoIdInput.extend({
  access: z.enum(SHARE_ACCESS).optional().describe('team: only the team. invited: also the people added with add_video_people. link: anyone who has the link.'),
  linkRole: z.enum(SHARE_ROLES).optional().describe('What anyone with the link may do while access is link. comment includes watching.'),
  offAt: z
    .union([z.literal('now'), z.iso.datetime({ offset: true })])
    .nullable()
    .optional()
    .describe('When the link turns off for everyone outside the team: an ISO 8601 time, now, or null to keep it on.'),
  allowDownload: z.boolean().optional().describe('Whether guests get a download button.'),
  showEarlierVersions: z.boolean().optional().describe('Whether guests can also open the versions before the newest.'),
  unchangedSince: z.iso.datetime({ offset: true }).optional().describe('Change it only if nobody changed the sharing since it was read: its changedAt.'),
})

/** Changes the settings given. */
export async function updateVideoSharing(actor: VideoActor, { videoId, offAt, unchangedSince, ...changes }: z.infer<typeof updateVideoSharingInput>) {
  const found = await getVideoSharing(actor, { videoId })
  if (!found.ok) return found
  const changed = await db
    .update(videoShare)
    .set({ ...changes, ...(offAt !== undefined && { offAt: offAt === null ? null : offAt === 'now' ? new Date() : new Date(offAt) }), updatedAt: changedNow() })
    .where(and(eq(videoShare.videoId, videoId), unchangedSince === undefined ? undefined : eq(videoShare.updatedAt, new Date(unchangedSince))))
    .returning({ videoId: videoShare.videoId })
  if (changed.length === 0) return { ok: false, error: 'changed' } as const
  return { ok: true, sharing: await sharingOf(videoId) } as const
}

/** Gives the video a new link. The old one stops at once, for everyone, so nobody counts as emailed anymore. */
export async function replaceVideoLink(actor: VideoActor, { videoId }: z.infer<typeof videoIdInput>) {
  if (!(await ownedVideo(actor, videoId))) return NOT_FOUND
  const token = randomSecret()
  await db.batch([
    db.insert(videoShare).values({ videoId, token }).onConflictDoUpdate({ target: videoShare.videoId, set: { token, replacedAt: new Date(), updatedAt: changedNow() } }),
    db.update(videoSharePerson).set({ emailedAt: null }).where(eq(videoSharePerson.videoId, videoId)),
  ])
  return { ok: true, sharing: await sharingOf(videoId) } as const
}

export const addVideoPeopleInput = videoIdInput.extend({
  emails: z.array(email).min(1).max(MAX_INVITE_EMAILS).describe('Email addresses of people outside the team.'),
  role: z.enum(SHARE_ROLES).optional().describe('What they may do. comment includes watching. Omit it for comment, or to keep the role of someone who has one.'),
  message: z.string().trim().max(500).optional().describe('A note from the user, shown in the email as their words. Web addresses in it are not links.'),
  alsoLetIn: z.array(email).optional().describe('Only after team_only: the people it named, once the user agreed that they get back in too.'),
  onlyEmail: z.boolean().optional().describe('Only email the link to those given who can open it already, such as after a failed email or a new link. Nobody gets access, and roles stay.'),
})

/**
 * Gives people outside the team access by email, or another role to those who have it, and emails the link to those who
 * haven't had it yet. So a repeat emails nobody twice, and sends what failed. A video that was team only opens for the
 * people added. Someone in the team has access already, and is left out. When that would also let back in others
 * who were added before it became team only, it changes nothing and names them, until `alsoLetIn` names them all.
 * `onlyEmail` changes no access: whoever lost it in the meantime comes back as `no_access`.
 *
 * It is also the yes to someone who asked for access. They get an email even if they had one before the video was closed.
 */
export async function addVideoPeople(actor: VideoActor, input: z.infer<typeof addVideoPeopleInput>) {
  const { videoId, role, message, alsoLetIn = [], onlyEmail } = input
  const owned = await ownedVideo(actor, videoId)
  if (!owned) return NOT_FOUND
  const emails = [...new Set(input.emails)]
  const alreadyOnTeam = (await membersWith(owned.brandId, emails)).map((row) => row.email)
  const added = emails.filter((to) => !alreadyOnTeam.includes(to))
  const asked = await askersAmong(videoId, added)
  if (added.length > 0 && !onlyEmail) {
    const { access, offAt, people } = await sharingOf(videoId)
    if (linkOff({ offAt })) return { ok: false, error: 'link_off' } as const
    const others = people.filter((person) => !added.includes(person.email))
    if (access === 'team' && others.some((person) => !alsoLetIn.includes(person.email))) return { ok: false, error: 'team_only', people: others } as const
    // The write checks again, so that what someone else chooses or whom they add in the meantime doesn't let anyone in unasked.
    const nobodyElse = notExists(
      db.select({ one: sql`1` }).from(videoSharePerson).where(and(eq(videoSharePerson.videoId, videoId), sql`${videoSharePerson.email} NOT IN (SELECT value FROM json_each(${JSON.stringify([...added, ...alsoLetIn])}))`)),
    )
    const stillClosed = and(eq(videoShare.videoId, videoId), eq(videoShare.access, 'team'), nobodyElse)
    const opening = access === 'team' ? [db.update(videoShare).set({ access: 'invited' }).where(stillClosed)] : []
    const open = exists(db.select({ one: sql`1` }).from(videoShare).where(and(eq(videoShare.videoId, videoId), ne(videoShare.access, 'team'), or(isNull(videoShare.offAt), sql`${videoShare.offAt} > unixepoch('subsec') * 1000`))))
    const [first, ...rest] = added.map((to) =>
      db
        .insert(videoSharePerson)
        .values({ videoId, email: to, role: role ?? 'comment', invitedByUserId: actor.userId })
        .onConflictDoUpdate({ target: [videoSharePerson.videoId, videoSharePerson.email], set: { ...(role && { role }), ...(asked.includes(to) && { emailedAt: null }), updatedAt: new Date() } }),
    )
    await db.batch([
      first,
      ...rest,
      ...opening,
      db.update(videoShare).set({ updatedAt: changedNow() }).where(eq(videoShare.videoId, videoId)),
      // Answered, unless someone closed the video or turned the link off in the meantime.
      db.delete(videoAccessRequest).where(and(requestsOf(videoId, asked), open)),
    ])
  }
  const sharing = await sharingOf(videoId)
  const closed = sharing.access === 'team' || linkOff(sharing)
  const to = added.filter((one) => closed || !sharing.people.some((person) => person.email === one && person.emailedAt))
  if (to.length === 0) return { ok: true, sharing, alreadyOnTeam, notEmailed: [] } as const
  const token = new URL(sharing.url).searchParams.get('link')!
  const notEmailed = await emailInvites(actor, { videoId, title: owned.title, url: sharing.url, token, to, asked, message })
  return { ok: true, sharing: await sharingOf(videoId), alreadyOnTeam, notEmailed } as const
}

export const setVideoPersonRoleInput = videoIdInput.extend({
  email: email.describe('Their address, from people in get_video_sharing.'),
  role: z.enum(SHARE_ROLES).describe('What they may do. comment includes watching.'),
})

/** Another role for someone who has access by email. It emails nobody, and a video that is team only stays that way. */
export async function setVideoPersonRole(actor: VideoActor, { videoId, email, role }: z.infer<typeof setVideoPersonRoleInput>) {
  if (!(await ownedVideo(actor, videoId))) return NOT_FOUND
  const set = await db.update(videoSharePerson).set({ role, updatedAt: new Date() }).where(and(eq(videoSharePerson.videoId, videoId), eq(videoSharePerson.email, email))).returning({ email: videoSharePerson.email })
  if (set.length === 0) return { ok: false, error: 'not_added' } as const
  return { ok: true, sharing: await sharingOf(videoId) } as const
}

export const removeVideoPersonInput = videoIdInput.extend({ email: email.describe('Their address, from get_video_sharing.') })

/** Takes someone's access by email away. While access is `link` they can still open the link, like anyone. */
export async function removeVideoPerson(actor: VideoActor, input: z.infer<typeof removeVideoPersonInput>) {
  if (!(await ownedVideo(actor, input.videoId))) return NOT_FOUND
  await db.delete(videoSharePerson).where(and(eq(videoSharePerson.videoId, input.videoId), eq(videoSharePerson.email, input.email)))
  return { ok: true, sharing: await sharingOf(input.videoId) } as const
}

export const declineVideoAccessInput = videoIdInput.extend({ email: email.describe('Their address, from requests in get_video_sharing.') })

/**
 * Says no to someone who asked for access. Nobody tells them, and asking again reaches nobody. Adding them still works.
 * `not_waiting` when they didn't ask, or were let in. Safe to repeat.
 */
export async function declineVideoAccess(actor: VideoActor, input: z.infer<typeof declineVideoAccessInput>) {
  const { videoId } = input
  if (!(await ownedVideo(actor, videoId))) return NOT_FOUND
  const declined = await db.update(videoAccessRequest).set({ declinedAt: new Date() }).where(requestsOf(videoId, [input.email])).returning({ videoId: videoAccessRequest.videoId })
  if (declined.length === 0) return { ok: false, error: 'not_waiting' } as const
  return { ok: true, sharing: await sharingOf(videoId) } as const
}

/** Someone who opens a link: signed in, or not (null). */
export type Viewer = { userId: string } | null

/** The video behind a link, if the link lets this viewer in, and what they may do. Asked again for every request, so a change counts at once. */
export async function sharedVideo(viewer: Viewer, token: string) {
  const found = await db
    .select({ share: videoShare, id: video.id, title: video.title, brandId: video.brandId, brandName: brand.name })
    .from(videoShare)
    .innerJoin(video, eq(video.id, videoShare.videoId))
    .innerJoin(brand, eq(brand.id, video.brandId))
    .where(eq(videoShare.token, token))
    .get()
  if (!found || !(await featureOn(found))) return NOT_FOUND
  if (viewer && (await requireBrand(viewer.userId, found.brandId))) return { ok: true, ...found, as: 'team', role: 'comment' } as const
  const invited =
    viewer &&
    (await db
      .select({ role: videoSharePerson.role })
      .from(videoSharePerson)
      .innerJoin(user, eq(sql`lower(${user.email})`, videoSharePerson.email))
      .where(and(eq(videoSharePerson.videoId, found.id), eq(user.id, viewer.userId), eq(user.emailVerified, true)))
      .get())
  const guest = guestRole(found.share, invited?.role)
  return guest.ok ? ({ ok: true, ...found, as: 'guest', role: guest.role } as const) : { ...guest, closed: found }
}

/** The cuts a link shows, the newest first: only versions whose file is here, and only the newest unless the team shows earlier ones. */
const sharedDrafts = (videoId: string, showEarlierVersions: boolean) =>
  db
    .select({
      id: videoDraft.id,
      versionNumber: sql<number>`${videoDraft.versionNumber}`,
      contentType: videoDraft.contentType,
      durationMs: videoDraft.durationMs,
      width: videoDraft.width,
      height: videoDraft.height,
      hasPoster: sql<boolean>`${videoDraft.posterKey} IS NOT NULL`.mapWith(Boolean),
      createdAt: videoDraft.createdAt,
    })
    .from(videoDraft)
    .where(and(eq(videoDraft.videoId, videoId), isNotNull(videoDraft.versionNumber), eq(videoDraft.status, 'ready')))
    .orderBy(desc(videoDraft.versionNumber))
    .limit(showEarlierVersions ? -1 : 1)

export const shareLinkInput = z.object({ link: z.string().max(100) })

export type SharedVideo = {
  title: string
  brandName: string
  /** Only for a member of the team, who sees what a guest sees: who else can open the link, and the video's id if they can open it in the app. */
  team: { access: ShareAccess; linkOff: boolean; changedAt: Date; videoId: string | null } | null
  role: ShareRole
  /** The viewer, if they are signed in. Someone who only confirmed their email has no name yet. */
  you: { name: string | null } | null
  allowDownload: boolean
  drafts: Awaited<ReturnType<typeof sharedDrafts>>
  /** Those for everyone who can open the link, also on versions it doesn't show. */
  comments: SharedCommentThread[]
}

/** Someone who may not open the video: whether they asked to, and whether they have a name to ask with. */
export type Outsider = { asked: boolean; named: boolean }
type Refusal = { ok: false; error: 'not_found' | 'link_off' } | { ok: false; error: 'no_access'; you: Outsider | null }

const nameOf = (row: { displayName: string | null; name: string } | undefined) => row?.displayName || row?.name

/** Who the viewer is, by their verified email and a name. Someone new has no name yet, and `name` becomes theirs. */
export async function namedViewer(viewer: Viewer, name: string | undefined) {
  const person = viewer && (await actorRow(viewer.userId))
  if (!viewer || !person?.emailVerified) return { ok: false, error: 'signed_out' } as const
  const known = nameOf(person)
  if (known) return { ok: true, userId: viewer.userId, email: person.email, name: known } as const
  if (!name) return { ok: false, error: 'name_needed' } as const
  await db.update(user).set({ name }).where(and(eq(user.id, viewer.userId), eq(user.name, '')))
  return { ok: true, userId: viewer.userId, email: person.email, name } as const
}
export const viewerName = z.string().trim().min(1).max(80).optional()

/** What a link shows this viewer. A refusal says nothing about the video or its team, and not that a request was declined. */
export async function openSharedVideo(viewer: Viewer, { link }: z.infer<typeof shareLinkInput>): Promise<{ ok: true; video: SharedVideo } | Refusal> {
  const found = await sharedVideo(viewer, link)
  if (!found.ok) {
    if (found.error !== 'no_access') return { ok: false, error: found.error }
    if (!viewer) return { ok: false, error: 'no_access', you: null }
    const [person, request] = await Promise.all([actorRow(viewer.userId), requestBy(viewer.userId, found.closed.id)])
    return { ok: false, error: 'no_access', you: { asked: request !== undefined, named: Boolean(nameOf(person)) } }
  }
  const { title, brandName, role, share } = found
  const [drafts, person, inApp] = await Promise.all([
    sharedDrafts(found.id, share.showEarlierVersions),
    viewer ? actorRow(viewer.userId) : undefined,
    // The feature may be on for the team through someone else.
    found.as === 'team' && viewer ? ownedVideo(viewer, found.id) : undefined,
  ])
  const team = found.as === 'team' ? { access: share.access, linkOff: linkOff(share), changedAt: share.updatedAt, videoId: inApp?.id ?? null } : null
  const comments = await sharedComments(found.id, viewer?.userId ?? null, drafts)
  return { ok: true, video: { title, brandName, role, team, you: person ? { name: nameOf(person) || null } : null, allowDownload: share.allowDownload, drafts, comments } }
}

const requestBy = (userId: string, videoId: string) =>
  db.select({ videoId: videoAccessRequest.videoId }).from(videoAccessRequest).where(and(eq(videoAccessRequest.videoId, videoId), eq(videoAccessRequest.userId, userId))).get()

/** The most requests that wait for one video, so that strangers with its link can't flood the team. */
const MAX_WAITING = 50

export const askForVideoAccessInput = shareLinkInput.extend({
  /** Needed from someone who has no name yet. */
  name: viewerName,
  message: z.string().trim().max(500).optional(),
})

/**
 * Asks the team to let this viewer in, and emails those who run it. Once: asking again changes nothing and emails nobody,
 * also after a no, and answers the same. Someone who can open the video already is told so (`ok`), and asks nobody.
 */
export async function askForVideoAccess(
  viewer: Viewer,
  { link, name, message }: z.infer<typeof askForVideoAccessInput>,
): Promise<{ ok: true } | { ok: false; error: 'signed_out' | 'not_found' | 'link_off' | 'name_needed' | 'too_many' }> {
  const found = await sharedVideo(viewer, link)
  if (found.ok) return { ok: true }
  if (found.error !== 'no_access') return { ok: false, error: found.error }
  const person = await namedViewer(viewer, name)
  if (!person.ok) return person
  const { userId } = person
  const { id: videoId, title, brandId } = found.closed
  // One statement counts and takes the place, so that requests at the same time can't pass the limit together. It also
  // finds nobody who joined the team in the meantime.
  const joined = db.select({ one: sql`1` }).from(brandMember).where(and(eq(brandMember.brandId, brandId), eq(brandMember.userId, userId)))
  const [asked] = await db
    .insert(videoAccessRequest)
    .select(
      db
        .select({
          videoId: sql<string>`${videoId}`.as('video_id'),
          userId: user.id,
          message: sql<string | null>`${message || null}`.as('message'),
          declinedAt: sql<Date | null>`NULL`.as('declined_at'),
          createdAt: sql<Date>`${Date.now()}`.as('created_at'),
        })
        .from(user)
        .where(and(eq(user.id, userId), notExists(joined), lt(db.$count(videoAccessRequest, waiting(videoId)), MAX_WAITING))),
    )
    .onConflictDoNothing()
    .returning({ videoId: videoAccessRequest.videoId })
  if (!asked) return (await requestBy(userId, videoId)) || (await requireBrand(userId, brandId)) ? { ok: true } : { ok: false, error: 'too_many' }
  const url = new URL(`/login?${new URLSearchParams({ next: `/videos/${videoId}?share=1` })}`, env.BETTER_AUTH_URL).toString()
  const from = { name: person.name, email: person.email }
  // The Share button shows the request too, so one that can't be emailed isn't lost.
  await Promise.all((await answerersOf(brandId)).map((to) => sendAccessRequestEmail(to, { title, from, message: message || null, url }).catch((error) => console.error('Access request email failed', { error: String(error) }))))
  return { ok: true }
}

/** Who is emailed about a request: the owners and admins who can open video projects, or else the first member who can. */
async function answerersOf(brandId: string) {
  const members = await db
    .select({ userId: user.id, email: user.email, role: brandMember.role })
    .from(brandMember)
    .innerJoin(user, eq(user.id, brandMember.userId))
    .where(eq(brandMember.brandId, brandId))
    .orderBy(asc(brandMember.createdAt))
  const able = (await Promise.all(members.map(async (member) => ((await flagEnabledForUser('videoEditing', member.userId)) ? [member] : [])))).flat()
  const running = able.filter((member) => member.role !== 'member')
  return (running.length > 0 ? running : able.slice(0, 1)).map((member) => member.email)
}

/** Serves a cut, or its poster, that a link shows this viewer. */
export async function serveSharedDraft(viewer: Viewer, link: string, draftId: string, request: Request, part: 'file' | 'poster' = 'file') {
  const found = await sharedVideo(viewer, link)
  if (!found.ok || (isDownload(request) && !found.share.allowDownload)) return notFound()
  if (!(await sharedDrafts(found.id, found.share.showEarlierVersions)).some((draft) => draft.id === draftId)) return notFound()
  const file = await db.select().from(videoDraft).where(eq(videoDraft.id, draftId)).get()
  if (!file) return notFound()
  // Its own file name may say more than the team meant to.
  const fileName = `${found.title} v${file.versionNumber}${/\.\w+$/.exec(file.fileName)?.[0] ?? ''}`
  return part === 'poster' ? posterResponse(file, NO_COPY) : fileResponse({ ...file, fileName }, request, NO_COPY)
}
