// Passwords: the emailed reset link, changing a password, and setting the first one. Better Auth's own endpoints for these
// are off (disabledPaths in auth.ts). A reset link's secret is saved here only as a hash. Every saved password signs out the
// user's other sessions and ends their reset links, in one transaction.
import { env, waitUntil } from 'cloudflare:workers'
import { and, eq, gt, like, ne, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from '#/lib/password'
import { auth } from './auth'
import { db } from './db/client'
import { account, session, user, verification } from './db/schema'
import { sendPasswordResetEmail } from './email'
import { errorCode, log } from './log'
import { randomSecret, sha256Hex } from './mcp/oauth'
import { captureServerException } from './posthog'
import { turnstilePassed } from './turnstile'

export const RESET_LINK_MINUTES = 60
/** How long after signing in someone may set a first password without proving who they are again. */
const RECENT_SIGN_IN_MS = 15 * 60_000

/** A signed-in user and the session they are using. */
export type SessionActor = { userId: string; sessionId: string; signedInAt: Date }

const LINK = 'password-link:'
const linkId = async (token: string) => LINK + (await sha256Hex(token))
const dropLinks = (userId: string) => db.delete(verification).where(and(eq(verification.value, userId), like(verification.identifier, `${LINK}%`)))
const isLive = async (token: string) => and(eq(verification.identifier, await linkId(token)), gt(verification.expiresAt, new Date()))

const credentialOf = (userId: string) =>
  db.select({ id: account.id, password: account.password }).from(account).where(and(eq(account.userId, userId), eq(account.providerId, 'credential'))).get()

const newPassword = z.string().min(MIN_PASSWORD_LENGTH).max(MAX_PASSWORD_LENGTH)

async function savePassword(userId: string, password: string, ended: SQL | undefined) {
  const hash = await (await auth.$context).password.hash(password)
  const credential = await credentialOf(userId)
  await db.batch([
    credential
      ? db.update(account).set({ password: hash }).where(eq(account.id, credential.id))
      : // One id per user, so two requests at once don't make two rows.
        db
          .insert(account)
          .values({ id: `credential:${userId}`, accountId: userId, providerId: 'credential', userId, password: hash })
          .onConflictDoUpdate({ target: account.id, set: { password: hash } }),
    db.delete(session).where(and(eq(session.userId, userId), ended)),
    dropLinks(userId),
  ])
}

async function sendResetLink(email: string) {
  // An unverified address may belong to someone else, so it gets nothing. Its owner can log in with a code, which verifies it.
  const owner = await db.select({ id: user.id }).from(user).where(and(eq(user.email, email), eq(user.emailVerified, true))).get()
  if (!owner) return
  const token = randomSecret()
  await db.batch([
    dropLinks(owner.id),
    db.insert(verification).values({
      id: crypto.randomUUID(),
      identifier: await linkId(token),
      value: owner.id,
      expiresAt: new Date(Date.now() + RESET_LINK_MINUTES * 60_000),
    }),
  ])
  // After the #, so the secret reaches no server: not our request logs, and no Referer.
  await sendPasswordResetEmail(email, { url: new URL(`/reset-password#${token}`, env.BETTER_AUTH_URL).toString(), minutes: RESET_LINK_MINUTES })
}

export const requestPasswordResetInput = z.object({ email: z.string().trim().toLowerCase().max(254), turnstileToken: z.string().max(2048) })

/** Emails a reset link if the address has an account. The answer, and the time it takes, are the same if it has none. */
export async function requestPasswordReset(
  visitor: { ip: string | null },
  { email, turnstileToken }: z.output<typeof requestPasswordResetInput>,
): Promise<{ ok: true } | { ok: false; error: 'rate_limited' | 'captcha_failed' }> {
  const within = async (who: string) => (await env.OTP_LIMITER.limit({ key: `password-reset:${who}` })).success
  if (!(await within(visitor.ip ?? 'unknown'))) return { ok: false, error: 'rate_limited' }
  if (!(await turnstilePassed(turnstileToken, visitor.ip))) return { ok: false, error: 'captcha_failed' }
  if (!(await within(email))) return { ok: false, error: 'rate_limited' }
  waitUntil(
    sendResetLink(email).catch((error: unknown) => {
      captureServerException(error, 'worker', { route: 'password_reset' })
      log('error', 'Password reset email failed', errorCode(error))
    }),
  )
  return { ok: true }
}

export const resetLinkInput = z.object({ token: z.string().max(200) })

export async function resetLinkWorks({ token }: z.output<typeof resetLinkInput>) {
  return Boolean(await db.select({ id: verification.id }).from(verification).where(await isLive(token)).get())
}

export const resetPasswordInput = resetLinkInput.extend({ newPassword })

/** Spends the link, saves the password and signs the user out everywhere. */
export async function resetPassword({ token, newPassword }: z.output<typeof resetPasswordInput>): Promise<{ ok: true } | { ok: false; error: 'invalid_link' }> {
  const [link] = await db.delete(verification).where(await isLive(token)).returning({ userId: verification.value })
  if (!link) return { ok: false, error: 'invalid_link' }
  await savePassword(link.userId, newPassword, undefined)
  return { ok: true }
}

const signedInRecently = (actor: SessionActor) => Date.now() - actor.signedInAt.getTime() < RECENT_SIGN_IN_MS

export async function passwordStatus(actor: SessionActor) {
  const hasPassword = Boolean(await credentialOf(actor.userId))
  return { hasPassword, mustSignInAgain: !hasPassword && !signedInRecently(actor) }
}

export const changePasswordInput = z.object({ currentPassword: z.string().max(MAX_PASSWORD_LENGTH), newPassword })

/** Keeps the actor's session and ends the others. */
export async function changePassword(
  actor: SessionActor,
  { currentPassword, newPassword }: z.output<typeof changePasswordInput>,
): Promise<{ ok: true } | { ok: false; error: 'rate_limited' | 'no_password' | 'wrong_password' }> {
  if (!(await env.OTP_LIMITER.limit({ key: `${actor.userId}:change-password` })).success) return { ok: false, error: 'rate_limited' }
  const hash = (await credentialOf(actor.userId))?.password
  if (!hash) return { ok: false, error: 'no_password' }
  if (!(await (await auth.$context).password.verify({ hash, password: currentPassword }))) return { ok: false, error: 'wrong_password' }
  await savePassword(actor.userId, newPassword, ne(session.id, actor.sessionId))
  return { ok: true }
}

export const setPasswordInput = z.object({ newPassword })

/** The first password of an account made with an email code or Google. Takes a recent sign-in, so that a session left open or stolen can't add a lasting way in. */
export async function setPassword(actor: SessionActor, { newPassword }: z.output<typeof setPasswordInput>): Promise<{ ok: true } | { ok: false; error: 'has_password' | 'sign_in_again' }> {
  if (await credentialOf(actor.userId)) return { ok: false, error: 'has_password' }
  if (!signedInRecently(actor)) return { ok: false, error: 'sign_in_again' }
  await savePassword(actor.userId, newPassword, ne(session.id, actor.sessionId))
  return { ok: true }
}
