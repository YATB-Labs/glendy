import { describe, expect, it } from 'vitest'
import { deriveStep, onboardingStepRedirect, redirectFor, resumePage, type Area, type OnboardingMilestones, type ViewerStatus } from './access'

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

describe('resumePage', () => {
  const none: OnboardingMilestones = { welcome: false, you: false, brand: false, connect: false, agent: false }

  it.each([
    [[], 'welcome'],
    [['welcome'], 'you'],
    [['welcome', 'you'], 'brand'],
    [['welcome', 'you', 'brand'], 'connect'],
    [['welcome', 'you', 'brand', 'agent'], 'connect'],
    [['welcome', 'you', 'brand', 'connect'], 'agent'],
    [['welcome', 'you', 'brand', 'connect', 'agent'], 'start'],
  ] as const)('with %j finished -> %s', (finished, page) => {
    expect(resumePage({ ...none, ...Object.fromEntries(finished.map((m) => [m, true])) })).toBe(page)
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
