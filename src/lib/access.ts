import type { WelcomeScreenId } from './welcome-story'

export const ONBOARDING_STEPS = ['you', 'brand', 'connect', 'agent'] as const
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number]

/** What a user finishes in onboarding, in order: the welcome story, then the steps. */
export const ONBOARDING_MILESTONES = ['welcome', ...ONBOARDING_STEPS] as const
export type OnboardingMilestones = Record<(typeof ONBOARDING_MILESTONES)[number], boolean>
/** `start` is the first-session prompt after the last step. */
export type OnboardingPage = keyof OnboardingMilestones | 'start'

export type Viewer =
  | { status: 'anonymous' }
  /** `step` is the furthest step they may open, `resume` the page they left off on, and `welcomeScreen` the story screen they last saw. */
  | { status: 'needs-onboarding'; step: OnboardingStep; resume: OnboardingPage; welcomeScreen: WelcomeScreenId | null; userId: string; email: string; name: string }
  /** `agentConnected`: an AI agent is signed in and has called `verify_connection`. */
  | { status: 'ready'; agentConnected: boolean; userId: string; email: string; displayName: string }

export type ViewerStatus = Viewer['status']

export type Area = 'guest-only' | 'onboarding' | 'app'

export type Destination = '/login' | '/onboarding' | '/mcp' | '/accounts'

/** All of a viewer that decides where they go. */
type Entrant = { status: 'anonymous' } | { status: 'needs-onboarding' } | { status: 'ready'; agentConnected: boolean }

/** Where a viewer belongs, and so where a login ends: onboarding until it is finished, then /mcp until an agent is connected, then /accounts. */
function homeOf(viewer: Entrant): Destination {
  if (viewer.status === 'anonymous') return '/login'
  if (viewer.status === 'needs-onboarding') return '/onboarding'
  return viewer.agentConnected ? '/accounts' : '/mcp'
}

const ALLOWED: Record<Area, ReadonlySet<ViewerStatus>> = {
  'guest-only': new Set(['anonymous']),
  onboarding: new Set(['needs-onboarding']),
  app: new Set(['ready']),
}

/** Where to send a viewer who tries to enter `area`, or null to let them in. */
export function redirectFor(viewer: Entrant, area: Area): Destination | null {
  return ALLOWED[area].has(viewer.status) ? null : homeOf(viewer)
}

/** The furthest onboarding step the user may open, derived from what is saved. Connecting an account can be skipped, so a brand opens both steps after it. */
export function deriveStep(saved: { hasProfile: boolean; hasBrand: boolean }): OnboardingStep {
  if (!saved.hasProfile) return 'you'
  return saved.hasBrand ? 'agent' : 'brand'
}

/** Where `/onboarding` sends a user: the first thing they have not finished. */
export const resumePage = (done: OnboardingMilestones): OnboardingPage => ONBOARDING_MILESTONES.find((m) => !done[m]) ?? 'start'

/** A user may go back to any earlier step, but not ahead of the step they are on. */
export function onboardingStepRedirect(requested: OnboardingStep, current: OnboardingStep): OnboardingStep | null {
  return ONBOARDING_STEPS.indexOf(requested) <= ONBOARDING_STEPS.indexOf(current) ? null : current
}
