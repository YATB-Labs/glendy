// Loops sends the product updates and tips. Self-hosted builds leave LOOPS_API_KEY unset, so nobody is ever added.
// The privacy policy names what Loops gets: email address, name, account ID, sign-up date, and that someone hasn't
// connected an AI agent or that their free weekly MCP calls reset, with the names of their brands without a plan. Send
// nothing else.
import { env, waitUntil } from 'cloudflare:workers'
import { and, eq, gt, lte, notExists } from 'drizzle-orm'
import { db } from './db/client'
import { mcpOauthGrant, profile, user } from './db/schema'
import { captureServerException } from './posthog'

export const loopsReady = () => Boolean(env.LOOPS_API_KEY?.trim())

async function loops(method: 'GET' | 'POST' | 'PUT', path: string, body?: object): Promise<unknown> {
  const response = await fetch(`${env.LOOPS_API_BASE_URL || 'https://app.loops.so/api/v1'}${path}`, {
    method,
    headers: { authorization: `Bearer ${env.LOOPS_API_KEY!.trim()}`, 'content-type': 'application/json' },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(5000),
  })
  // The path only: Loops' answer can quote the contact.
  if (!response.ok) throw new Error(`Loops ${method} ${path.split('?')[0]} failed: HTTP ${response.status}`)
  return response.json()
}

export type ProductUpdatesChoice = { userId: string; email: string; name: string; wanted: boolean; /** They said no before. */ resubscribe: boolean }

/** Adds someone who wants product updates to Loops, which starts its "Contact added" workflow the first time. Someone who doesn't is unsubscribed if Loops has them, and never added. */
export async function saveLoopsContact({ userId, email, name, wanted, resubscribe }: ProductUpdatesChoice) {
  if (!wanted) {
    const found = (await loops('GET', `/contacts/find?userId=${encodeURIComponent(userId)}`)) as unknown[]
    if (found.length) await loops('PUT', '/contacts/update', { userId, subscribed: false })
    return
  }
  const [firstName, ...rest] = name.trim().split(/\s+/)
  await loops('PUT', '/contacts/update', {
    userId,
    email,
    firstName,
    ...(rest.length && { lastName: rest.join(' ') }),
    source: 'Glendy sign-up',
    // A new contact starts subscribed. Sending it every time would undo an unsubscribe made from an email.
    ...(resubscribe && { subscribed: true }),
  })
}

/** Tells Loops after the response, so that Loops being down never holds up onboarding. */
export function syncProductUpdates(choice: ProductUpdatesChoice) {
  if (!loopsReady()) return
  // shortcut: one try, and a failure goes to Error Tracking; add a retry from profile.product_updates if it happens often.
  waitUntil(
    saveLoopsContact(choice).catch((error) => {
      console.error('Loops contact not saved', { user_id: choice.userId, error: String(error) })
      captureServerException(error, 'worker', { integration: 'loops' })
    }),
  )
}

/** Whether Loops has this person and may email them. It doesn't have everyone who wants updates: sign-ups from before `saveLoopsContact` were not added. */
export async function inLoopsAudience(userId: string) {
  const [contact] = (await loops('GET', `/contacts/find?userId=${encodeURIComponent(userId)}`)) as { subscribed?: boolean }[]
  return contact?.subscribed === true
}

const DAY_MS = 86_400_000

/** Sends `eventName` for each person whom `claim` lets through, and throws at the end if any failed. An email can only use a property that is also on the event in Loops. */
export async function sendLoopsEvents(eventName: string, people: { userId: string; eventProperties?: Record<string, string> }[], claim: (userId: string) => Promise<boolean> = async () => true) {
  const failures: unknown[] = []
  // shortcut: one at a time, which stays under Loops' 10 requests a second; use a Workflow past about 1,000 people a day.
  for (const { userId, eventProperties } of people) {
    try {
      // By user ID alone, Loops refuses someone it doesn't have. With an email address it would add them.
      if (await claim(userId)) await loops('POST', '/events/send', { userId, eventName, eventProperties })
    } catch (error) {
      failures.push(error)
    }
  }
  if (failures.length) throw new Error(`Loops event ${eventName} failed for ${failures.length} of ${people.length}`, { cause: failures[0] })
}

/**
 * Tells Loops about each person who signed up 2 to 7 days ago, wants product updates and never connected an agent. The
 * event starts a workflow there, which must let each contact in once: a person gets the event on every weekday run
 * in those days, so that a failed run or a paused workflow loses nobody.
 */
export async function reportUnconnected(now: Date) {
  if (!loopsReady()) return
  const people = await db
    .select({ userId: user.id })
    .from(user)
    .innerJoin(profile, eq(profile.userId, user.id))
    .where(
      and(
        eq(profile.productUpdates, true),
        gt(user.createdAt, new Date(now.getTime() - 7 * DAY_MS)),
        lte(user.createdAt, new Date(now.getTime() - 2 * DAY_MS)),
        notExists(db.select({ id: mcpOauthGrant.id }).from(mcpOauthGrant).where(eq(mcpOauthGrant.userId, user.id))),
      ),
    )
  await sendLoopsEvents('agent_not_connected', people)
}
