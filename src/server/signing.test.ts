import { beforeEach, describe, expect, it, vi } from 'vitest'

// The key is cached per purpose for the Worker's life, so each test loads the modules afresh.
beforeEach(() => void vi.resetModules())
async function signingWith(key: string | undefined) {
  const { env } = await import('cloudflare:workers')
  Object.assign(env, { TOKEN_ENCRYPTION_KEY: key })
  return import('./signing')
}

describe('signUntil', () => {
  it('signs for one purpose, one message and until the expiry', async () => {
    const { signUntil, verifyUntil } = await signingWith(Buffer.alloc(32, 7).toString('base64'))
    const { expires, sig } = await signUntil('media', 'm1', 60)
    expect(await verifyUntil('media', 'm1', expires, sig)).toBe(true)
    expect(await verifyUntil('render', 'm1', expires, sig)).toBe(false)
    expect(await verifyUntil('media', 'm2', expires, sig)).toBe(false)
    expect(await verifyUntil('media', 'm1', expires, sig, (expires + 1) * 1000)).toBe(false)
  })

  it.each([undefined, '', Buffer.alloc(16).toString('base64')])('refuses to sign with the key %o', async (key) => {
    const { signUntil } = await signingWith(key)
    await expect(signUntil('media', 'm1', 60)).rejects.toThrow('32 bytes')
  })
})
