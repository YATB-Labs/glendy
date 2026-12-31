import { describe, expect, it } from 'vitest'
import { deriveStep, onboardingStepRedirect, redirectFor, resumePage, type OnboardingMilestones } from './access'

describe('redirectFor', () => {
  const anonymous = { status: 'anonymous' } as const
  const onboarding = { status: 'needs-onboarding' } as const
  const noAgent = { status: 'ready', agentConnected: false } as const
  const connected = { status: 'ready', agentConnected: true } as const

  it.each([
    [anonymous, 'guest-only', null],
    [anonymous, 'onboarding', '/login'],
    [anonymous, 'app', '/login'],
    [onboarding, 'guest-only', '/onboarding'],
    [onboarding, 'onboarding', null],
    [onboarding, 'app', '/onboarding'],
    [noAgent, 'guest-only', '/mcp'],
    [noAgent, 'onboarding', '/mcp'],
    [noAgent, 'app', null],
    [connected, 'guest-only', '/accounts'],
    [connected, 'onboarding', '/accounts'],
    [connected, 'app', null],
  ] as const)('%o entering %s -> %s', (viewer, area, expected) => {
    expect(redirectFor(viewer, area)).toBe(expected)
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
