// AES-256-GCM sealing for OAuth tokens at rest (docs/design/creator-profile-onboarding.md 4.3).
// Format: v1.<keyId>.<iv>.<ciphertext>, base64url. The AAD binds a ciphertext to one connection and field,
// so a sealed token copied to another row or swapped between access and refresh fails to open.

type Key = { id: string; key: CryptoKey }
export type Keyring = { current: Key; byId: ReadonlyMap<string, Key> }

const b64url = (bytes: ArrayBuffer | Uint8Array) => Buffer.from(new Uint8Array(bytes)).toString('base64url')
const fromB64url = (text: string) => new Uint8Array(Buffer.from(text, 'base64url'))
const utf8 = new TextEncoder()

async function importKey(secret: string): Promise<Key> {
  const raw = new Uint8Array(Buffer.from(secret, 'base64'))
  if (raw.length !== 32) throw new Error('A token encryption key must be 32 bytes, base64-encoded')
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', raw))
  const id = Buffer.from(digest).toString('hex').slice(0, 8)
  return { id, key: await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']) }
}

/** `previous` is the key being rotated out. It can still open tokens, but nothing is sealed with it. */
export async function importKeyring(current: string, previous?: string): Promise<Keyring> {
  const keys = [await importKey(current), ...(previous ? [await importKey(previous)] : [])]
  return { current: keys[0], byId: new Map(keys.map((k) => [k.id, k])) }
}

export async function seal(keyring: Keyring, plaintext: string, aad: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const { id, key } = keyring.current
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: utf8.encode(aad) },
    key,
    utf8.encode(plaintext),
  )
  return `v1.${id}.${b64url(iv)}.${b64url(ciphertext)}`
}

export async function open(keyring: Keyring, sealed: string, aad: string): Promise<string> {
  const [version, keyId, iv, ciphertext] = sealed.split('.')
  if (version !== 'v1' || !ciphertext) throw new Error('Not a sealed token')
  const key = keyring.byId.get(keyId)
  if (!key) throw new Error(`No token encryption key with id ${keyId}`)
  const plaintext = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: fromB64url(iv), additionalData: utf8.encode(aad) },
    key.key,
    fromB64url(ciphertext),
  )
  return new TextDecoder().decode(plaintext)
}
