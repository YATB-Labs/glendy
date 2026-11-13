import { describe, expect, it } from 'vitest'
import { importKeyring, open, seal } from './seal'

const KEY_A = Buffer.alloc(32, 1).toString('base64')
const KEY_B = Buffer.alloc(32, 2).toString('base64')

describe('seal and open', () => {
  it('round-trips, with a fresh IV each time', async () => {
    const keyring = await importKeyring(KEY_A)
    const a = await seal(keyring, 'act.secret', 'c1:access')
    const b = await seal(keyring, 'act.secret', 'c1:access')
    expect(a).toMatch(/^v1\.[0-9a-f]{8}\.[\w-]+\.[\w-]+$/)
    expect(a).not.toEqual(b)
    expect(a).not.toContain('act.secret')
    expect(await open(keyring, a, 'c1:access')).toBe('act.secret')
  })

  it('refuses a token moved to another connection or field', async () => {
    const keyring = await importKeyring(KEY_A)
    const sealed = await seal(keyring, 'act.secret', 'c1:access')
    await expect(open(keyring, sealed, 'c2:access')).rejects.toThrow()
    await expect(open(keyring, sealed, 'c1:refresh')).rejects.toThrow()
  })

  it('refuses a tampered ciphertext', async () => {
    const keyring = await importKeyring(KEY_A)
    const sealed = await seal(keyring, 'act.secret', 'c1:access')
    const flipped = sealed.slice(0, -2) + (sealed.at(-2) === 'A' ? 'B' : 'A') + sealed.at(-1)
    await expect(open(keyring, flipped, 'c1:access')).rejects.toThrow()
  })

  it('opens tokens sealed with the previous key during rotation, and seals with the new one', async () => {
    const old = await seal(await importKeyring(KEY_A), 'act.secret', 'c1:access')
    const rotated = await importKeyring(KEY_B, KEY_A)
    expect(await open(rotated, old, 'c1:access')).toBe('act.secret')
    const resealed = await seal(rotated, 'act.secret', 'c1:access')
    expect(resealed.split('.')[1]).toBe(rotated.current.id)
    await expect(open(await importKeyring(KEY_A), resealed, 'c1:access')).rejects.toThrow(/No token encryption key/)
  })

  it('rejects a key that is not 32 bytes', async () => {
    await expect(importKeyring(Buffer.alloc(16).toString('base64'))).rejects.toThrow(/32 bytes/)
  })
})
