import { afterEach, beforeEach, expect, it, vi } from 'vitest'

// posthog-js's own rule: identify sets $user_id, reset clears it.
const browser = vi.hoisted(() => ({ user: undefined as string | undefined, calls: [] as string[] }))
vi.mock('posthog-js', () => ({
  default: {
    get_property: () => browser.user,
    identify: (id: string) => {
      browser.user = id
      browser.calls.push(`identify ${id}`)
    },
    reset: () => {
      browser.user = undefined
      browser.calls.push('reset')
    },
  },
}))
const load = () => import('./posthog')

beforeEach(() => {
  vi.resetModules()
  Object.assign(browser, { user: undefined, calls: [] })
  vi.stubEnv('VITE_PUBLIC_POSTHOG_PROJECT_TOKEN', 'phc_test')
  vi.stubEnv('VITE_PUBLIC_POSTHOG_HOST', 'https://posthog.test')
})
afterEach(() => vi.unstubAllEnvs())

it('identifies a user once, however often it is asked, also after a reload', async () => {
  const { identifyUser } = await load()
  identifyUser('u1')
  identifyUser('u1')
  vi.resetModules()
  ;(await load()).identifyUser('u1')
  expect(browser.calls).toEqual(['identify u1'])
})

it('resets on Log out, so the next sign-in is identified again', async () => {
  const { identifyUser, resetPostHogIdentity } = await load()
  identifyUser('u1')
  resetPostHogIdentity()
  identifyUser('u1')
  expect(browser.calls).toEqual(['identify u1', 'reset', 'identify u1'])
})

it('resets before another user, so two people never become one', async () => {
  const { identifyUser } = await load()
  identifyUser('u1')
  identifyUser('u2')
  expect(browser.calls).toEqual(['identify u1', 'reset', 'identify u2'])
})

it('does nothing without the PostHog variables', async () => {
  vi.stubEnv('VITE_PUBLIC_POSTHOG_PROJECT_TOKEN', '')
  const { identifyUser, resetPostHogIdentity } = await load()
  identifyUser('u1')
  resetPostHogIdentity()
  expect(browser.calls).toEqual([])
})
