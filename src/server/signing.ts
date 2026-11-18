// HMAC signatures for short-lived URLs, with a key derived from TOKEN_ENCRYPTION_KEY per purpose, so signed URLs need
// no secret of their own and a signature made for one purpose never verifies for another.
import { env } from 'cloudflare:workers'

const keys = new Map<string, Promise<CryptoKey>>()

function key(purpose: string) {
  let found = keys.get(purpose)
  if (!found) {
    found = crypto.subtle
      .importKey('raw', Buffer.from(env.TOKEN_ENCRYPTION_KEY, 'base64'), 'HKDF', false, ['deriveKey'])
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
export async function sign(purpose: string, message: string) {
  return Buffer.from(await crypto.subtle.sign('HMAC', await key(purpose), new TextEncoder().encode(message))).toString('base64url')
}

/** Whether `signature` is `message`'s HMAC under `purpose`'s key, compared in constant time. */
export async function verify(purpose: string, message: string, signature: string) {
  return crypto.subtle.verify('HMAC', await key(purpose), Buffer.from(signature, 'base64url'), new TextEncoder().encode(message))
}
