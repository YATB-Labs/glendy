import { beforeEach, expect, it, vi } from 'vitest'
import { migratedDrizzle } from '#/server/db/test-db'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle>, send: vi.fn() }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))
vi.mock('#/server/email', () => ({ sendWaitlistEmail: harness.send }))

const { joinWaitlist, joinWaitlistInput } = await import('./join')

const rows = () => harness.current.sqlite.prepare('select email, source from waitlist order by created_at').all()
const join = (email: string, source: 'hero' | 'closing' = 'hero') => joinWaitlist(joinWaitlistInput.parse({ email, source }))

beforeEach(() => {
  harness.current = migratedDrizzle()
  harness.send.mockReset().mockResolvedValue(undefined)
})

it('stores the address lowercased and emails it once, however often it joins', async () => {
  expect(await join('  Dana@Example.com ')).toEqual({ ok: true })
  expect(await join('dana@example.com', 'closing')).toEqual({ ok: true })
  expect(rows()).toEqual([{ email: 'dana@example.com', source: 'hero' }])
  expect(harness.send).toHaveBeenCalledTimes(1)
  expect(harness.send).toHaveBeenCalledWith('dana@example.com')
})

it('keeps the address on the list when the email fails', async () => {
  harness.send.mockRejectedValue(new Error('send failed'))
  vi.spyOn(console, 'error').mockImplementation(() => {})
  expect(await join('eve@example.com', 'closing')).toEqual({ ok: true })
  expect(rows()).toEqual([{ email: 'eve@example.com', source: 'closing' }])
})

it('turns away what is not an email address', () => {
  expect(joinWaitlistInput.safeParse({ email: 'not-an-email', source: 'hero' }).success).toBe(false)
  expect(joinWaitlistInput.safeParse({ email: 'a@b.co', source: 'footer' }).success).toBe(false)
})
