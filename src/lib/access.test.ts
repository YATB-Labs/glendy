import { describe, expect, it } from 'vitest'
import { redirectFor, type Area, type ViewerStatus } from './access'

describe('redirectFor', () => {
  const cases: Array<[ViewerStatus, Area, string | null]> = [
    ['anonymous', 'guest-only', null],
    ['anonymous', 'onboarding', '/login'],
    ['anonymous', 'app', '/login'],
    ['needs-onboarding', 'guest-only', '/onboarding'],
    ['needs-onboarding', 'onboarding', null],
    ['needs-onboarding', 'app', '/onboarding'],
    ['ready', 'guest-only', '/app'],
    ['ready', 'onboarding', '/app'],
    ['ready', 'app', null],
  ]

  it.each(cases)('%s entering %s -> %s', (status, area, expected) => {
    expect(redirectFor(status, area)).toBe(expected)
  })
})
