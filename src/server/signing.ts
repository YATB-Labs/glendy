// HMAC signatures for short-lived URLs, with a key derived from TOKEN_ENCRYPTION_KEY per purpose, so signed URLs need
// no secret of their own and a signature made for one purpose never verifies for another.
import { env } from 'cloudflare:workers'

const keys = new Map<string, Promise<CryptoKey>>()

function key(purpose: string) {
  let found = keys.get(purpose)
  if (!found) {
    const secret = Buffer.from(env.TOKEN_ENCRYPTION_KEY ?? '', 'base64')
    // An empty or short key would make every signature forgeable.
    if (secret.length !== 32) throw new Error('TOKEN_ENCRYPTION_KEY must be 32 bytes, base64-encoded')
    found = crypto.subtle
      .importKey('raw', secret, 'HKDF', false, ['deriveKey'])
      .then((base) =>
        crypto.subtle.deriveKey(
          { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(), info: new TextEncoder().encode(purpose) },
          base,
          { name: 'HMAC', hash: 'SHA-256' },
          false,
          ['sign', 'verify'],
        ),
      )
    keys.set(purpose, found)
  }
  return found
}

/** The base64url HMAC of `message` under `purpose`'s key. */
async function sign(purpose: string, message: string) {
  return Buffer.from(await crypto.subtle.sign('HMAC', await key(purpose), new TextEncoder().encode(message))).toString('base64url')
}

/** Whether `signature` is `message`'s HMAC under `purpose`'s key, compared in constant time. */
async function verify(purpose: string, message: string, signature: string) {
  return crypto.subtle.verify('HMAC', await key(purpose), Buffer.from(signature, 'base64url'), new TextEncoder().encode(message))
}

/** A signature of `message` that expires `ttlS` seconds from now: it signs `${message}.${expires}`. */
export async function signUntil(purpose: string, message: string, ttlS: number, now = Date.now()) {
  const expires = Math.floor(now / 1000) + ttlS
  return { expires, sig: await sign(purpose, `${message}.${expires}`) }
}

/** Whether `sig` is signUntil's signature of `message` with `expires` (unix seconds, from a URL), and not yet expired. */
export async function verifyUntil(purpose: string, message: string, expires: string | number, sig: string, now = Date.now()) {
  const at = Number(expires)
  if (!sig || !Number.isInteger(at) || at * 1000 < now) return false
  return verify(purpose, `${message}.${at}`, sig)
}
