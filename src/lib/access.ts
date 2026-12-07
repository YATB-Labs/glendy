export const ONBOARDING_STEPS = ['you', 'brand', 'connect'] as const
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number]

export type Viewer =
  | { status: 'anonymous' }
  | { status: 'needs-onboarding'; step: OnboardingStep; userId: string; email: string; name: string }
  | { status: 'ready'; userId: string; email: string; displayName: string }

export type ViewerStatus = Viewer['status']

export type Area = 'guest-only' | 'onboarding' | 'app'

// Existing users can sign in in production (e.g. Meta App Review test account), while new sign-ups stay closed until
// launch (the waitlist takes their place) and remain open under `vite dev` for local work and verify:flow.
export const SIGN_IN_OPEN = true
export const SIGN_UP_OPEN = import.meta.env.DEV

export type Destination = '/login' | '/onboarding' | '/posts'

const HOME: Record<Exclude<ViewerStatus, 'anonymous'>, Destination> = {
  'needs-onboarding': '/onboarding',
  ready: '/posts',
}

const ALLOWED: Record<Area, ReadonlySet<ViewerStatus>> = {
  'guest-only': new Set(['anonymous']),
  onboarding: new Set(['needs-onboarding']),
  app: new Set(['ready']),
}

/** Where to send a viewer who tries to enter `area`, or null to let them in. */
export function redirectFor(status: ViewerStatus, area: Area): Destination | null {
  if (ALLOWED[area].has(status)) return null
  return status === 'anonymous' ? '/login' : HOME[status]
}

/** The first onboarding step the user hasn't done, derived from what is saved. */
export function deriveStep(saved: { hasProfile: boolean; hasBrand: boolean }): OnboardingStep {
  if (!saved.hasProfile) return 'you'
  return saved.hasBrand ? 'connect' : 'brand'
}

/** A user may go back to any earlier step, but not ahead of the step they are on. */
export function onboardingStepRedirect(requested: OnboardingStep, current: OnboardingStep): OnboardingStep | null {
  return ONBOARDING_STEPS.indexOf(requested) <= ONBOARDING_STEPS.indexOf(current) ? null : current
}
