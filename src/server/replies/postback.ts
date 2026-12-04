// Ask first's button payload (docs/design/auto-replies.md, "Ask first"): the reply_event id, signed together with the
// Instagram account it was sent from, so a tap can only name an event of the account it reached, and a forged or
// copied payload names none. Ported from socialqueue's postback-payload.ts.
import { env } from 'cloudflare:workers'

const PREFIX = 'gl:reply:'
const PAYLOAD = /^gl:reply:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):([0-9a-f]{64})$/

async function signature(accountId: string, eventId: string) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.BETTER_AUTH_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ])
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${PREFIX}${accountId}:${eventId}`))
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export const signReplyPostback = async (accountId: string, eventId: string) => `${PREFIX}${eventId}:${await signature(accountId, eventId)}`

/** The event id a tap's payload names, when it was signed for this account; null otherwise. */
export async function verifyReplyPostback(accountId: string, payload: string) {
  const match = PAYLOAD.exec(payload)
  if (!match) return null
  const expected = await signature(accountId, match[1])
  let diff = 0
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ match[2].charCodeAt(i)
  return diff === 0 ? match[1] : null
}
