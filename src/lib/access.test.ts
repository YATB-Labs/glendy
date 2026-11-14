import { describe, expect, it } from 'vitest'
import { deriveStep, onboardingStepRedirect, redirectFor, type Area, type ViewerStatus } from './access'

describe('redirectFor', () => {
  const cases: Array<[ViewerStatus, Area, string | null]> = [
    ['anonymous', 'guest-only', null],
    ['anonymous', 'onboarding', '/login'],
    ['anonymous', 'app', '/login'],
    ['needs-onboarding', 'guest-only', '/onboarding'],
    ['needs-onboarding', 'onboarding', null],
    ['needs-onboarding', 'app', '/onboarding'],
    ['ready', 'guest-only', '/analytics'],
    ['ready', 'onboarding', '/analytics'],
    ['ready', 'app', null],
  ]

  it.each(cases)('%s entering %s -> %s', (status, area, expected) => {
    expect(redirectFor(status, area)).toBe(expected)
  })
})

describe('deriveStep', () => {
  it.each([
    [{ hasProfile: false, hasBrand: false }, 'you'],
    [{ hasProfile: true, hasBrand: false }, 'brand'],
    [{ hasProfile: true, hasBrand: true }, 'connect'],
  ] as const)('%o -> %s', (saved, step) => {
    expect(deriveStep(saved)).toBe(step)
  })
})

describe('onboardingStepRedirect', () => {
  it.each([
    ['you', 'you', null],
    ['brand', 'you', 'you'],
    ['connect', 'you', 'you'],
    ['you', 'brand', null],
    ['brand', 'brand', null],
    ['connect', 'brand', 'brand'],
    ['you', 'connect', null],
    ['brand', 'connect', null],
    ['connect', 'connect', null],
  ] as const)('opening %s while on %s -> %s', (requested, current, expected) => {
    expect(onboardingStepRedirect(requested, current)).toBe(expected)
  })
})
