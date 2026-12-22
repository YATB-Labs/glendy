// The browser-free adapter for Meta's Instagram webhook (src/routes/api/webhooks/instagram.ts): the GET verification
// handshake and the signed POST. It verifies before parsing and hands the delivery to webhook.ts.
import { env } from 'cloudflare:workers'
import { errorCode, log } from '#/server/log'
import { captureServerException } from '#/server/posthog'
import { commentAutoReplyEnabled } from './flag'
import { parseInstagramDelivery, queueComments, queueTaps } from './webhook'

const MAX_BYTES = 1024 * 1024
const empty = (status: number) => new Response(null, { status })

/** Equal strings, in time that doesn't depend on where they differ: both are hashed to the same length first. */
async function sameSecret(a: string, b: string) {
  const digest = async (s: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))
  const [x, y] = await Promise.all([digest(a), digest(b)])
  let diff = 0
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i]
  return diff === 0
}

// Read optionally: a Worker without the secret answers 403 instead of crashing.
const verifyToken = () => (env as { META_WEBHOOK_VERIFY_TOKEN?: string }).META_WEBHOOK_VERIFY_TOKEN ?? ''

/** Meta's subscription check: echo hub.challenge when hub.verify_token is ours. */
export async function verifyInstagramWebhook(request: Request) {
  const query = new URL(request.url).searchParams
  const challenge = query.get('hub.challenge')
  const expected = verifyToken()
  if (query.get('hub.mode') !== 'subscribe' || !challenge || !expected || !(await sameSecret(query.get('hub.verify_token') ?? '', expected))) {
    return empty(403)
  }
  return new Response(challenge, { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } })
}

/** The body, at most MAX_BYTES, or null when it is longer. Never trusts content-length alone. */
async function boundedBody(request: Request): Promise<Uint8Array<ArrayBuffer> | null> {
  if (Number(request.headers.get('content-length')) > MAX_BYTES) return null
  if (!request.body) return new Uint8Array()
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let length = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    length += value.byteLength
    if (length > MAX_BYTES) {
      await reader.cancel().catch(() => undefined)
      return null
    }
    chunks.push(value)
  }
  const raw = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) {
    raw.set(chunk, offset)
    offset += chunk.byteLength
  }
  return raw
}

/** x-hub-signature-256: HMAC-SHA256 of the raw body with the app secret. crypto.subtle.verify compares in constant time. */
async function validSignature(raw: Uint8Array<ArrayBuffer>, header: string | null) {
  const hex = /^sha256=([a-f0-9]{64})$/i.exec(header ?? '')?.[1]
  if (!hex || !env.META_APP_SECRET) return false
  const signature = Uint8Array.from(hex.match(/../g)!.map((b) => parseInt(b, 16)))
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.META_APP_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify'])
  return crypto.subtle.verify('HMAC', key, signature, raw)
}

/**
 * A delivery: 413 over 1 MiB, 401 unsigned or badly signed, 400 unreadable, 200 once recorded. 500 only when recording
 * failed, so Meta delivers again and the replay deduplicates. While the flag is off it still checks the signature, then
 * answers 200 and ignores the delivery.
 */
export async function receiveInstagramWebhook(request: Request) {
  const signature = request.headers.get('x-hub-signature-256')
  if (!/^sha256=[a-f0-9]{64}$/i.test(signature ?? '')) return empty(401)
  const raw = await boundedBody(request)
  if (!raw) return empty(413)
  if (!(await validSignature(raw, signature))) return empty(401)
  if (!commentAutoReplyEnabled()) return empty(200)
  let delivery: ReturnType<typeof parseInstagramDelivery>
  try {
    delivery = parseInstagramDelivery(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw)))
  } catch {
    return empty(400)
  }
  // Both run whatever the other comes to; either one failing asks Meta to deliver again.
  const [comments, taps] = await Promise.allSettled([queueComments(delivery.comments), queueTaps(delivery.taps)])
  if (comments.status === 'fulfilled' && taps.status === 'fulfilled') return Response.json({ received: comments.value, taps: taps.value })
  for (const [part, result] of Object.entries({ comments, taps })) {
    if (result.status === 'fulfilled') continue
    log('error', 'Instagram webhook could not be recorded', { part, ...errorCode(result.reason) })
    captureServerException(result.reason, 'worker')
  }
  return empty(500)
}
