// Loops sends the product updates and tips. Self-hosted builds leave LOOPS_API_KEY unset, so nobody is ever added.
// The privacy policy names what Loops gets: email address, name, account ID and sign-up date. Send nothing else.
import { env, waitUntil } from 'cloudflare:workers'
import { captureServerException } from './posthog'

export const loopsReady = () => Boolean(env.LOOPS_API_KEY?.trim())

async function loops(method: 'GET' | 'PUT', path: string, body?: object): Promise<unknown> {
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
