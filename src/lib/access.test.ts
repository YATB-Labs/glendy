import { describe, expect, it } from 'vitest'
import { deriveStep, onboardingEntry, onboardingStepRedirect, redirectFor, type Area, type ViewerStatus } from './access'

describe('redirectFor', () => {
  const cases: Array<[ViewerStatus, Area, string | null]> = [
    ['anonymous', 'guest-only', null],
    ['anonymous', 'onboarding', '/login'],
    ['anonymous', 'app', '/login'],
    ['needs-onboarding', 'guest-only', '/onboarding'],
    ['needs-onboarding', 'onboarding', null],
    ['needs-onboarding', 'app', '/onboarding'],
    ['ready', 'guest-only', '/posts'],
    ['ready', 'onboarding', '/posts'],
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
    [{ hasProfile: true, hasBrand: true }, 'agent'],
  ] as const)('%o -> %s', (saved, step) => {
    expect(deriveStep(saved)).toBe(step)
  })
})

describe('onboardingEntry', () => {
  it.each([
    ['you', 'welcome'],
    ['brand', 'brand'],
    ['agent', 'connect'],
  ] as const)('a user on %s enters at %s', (step, entry) => {
    expect(onboardingEntry(step)).toBe(entry)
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
    ['you', 'agent', null],
    ['brand', 'agent', null],
    ['connect', 'agent', null],
    ['agent', 'you', 'you'],
    ['agent', 'brand', 'brand'],
    ['agent', 'agent', null],
  ] as const)('opening %s while on %s -> %s', (requested, current, expected) => {
    expect(onboardingStepRedirect(requested, current)).toBe(expected)
  })
})
