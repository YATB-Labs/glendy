import { beforeEach, describe, expect, it, vi } from 'vitest'

const env = vi.hoisted(() => ({ INTERNAL_ADMIN_EMAILS: undefined as string | undefined }))
vi.mock('cloudflare:workers', () => ({ env }))

const { isInternalAdminEmail } = await import('./internal-admin')

describe('isInternalAdminEmail', () => {
  beforeEach(() => {
    env.INTERNAL_ADMIN_EMAILS = undefined
  })

  it('is fail-closed when the allowlist is missing or blank', () => {
    expect(isInternalAdminEmail('staff@example.com')).toBe(false)
    env.INTERNAL_ADMIN_EMAILS = '  ,  '
    expect(isInternalAdminEmail('staff@example.com')).toBe(false)
    expect(isInternalAdminEmail(null)).toBe(false)
    expect(isInternalAdminEmail('')).toBe(false)
  })

  it('matches a listed address, ignoring case and surrounding space', () => {
    env.INTERNAL_ADMIN_EMAILS = ' Ada@Example.com , bob@example.com'
    expect(isInternalAdminEmail('ada@example.com')).toBe(true)
    expect(isInternalAdminEmail(' BOB@example.com ')).toBe(true)
    expect(isInternalAdminEmail('carol@example.com')).toBe(false)
  })
})
