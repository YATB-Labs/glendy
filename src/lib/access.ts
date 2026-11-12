export type Viewer =
  | { status: 'anonymous' }
  | { status: 'needs-onboarding'; userId: string; email: string; name: string }
  | { status: 'ready'; userId: string; email: string; displayName: string }

export type ViewerStatus = Viewer['status']

export type Area = 'guest-only' | 'onboarding' | 'app'

export type Destination = '/login' | '/onboarding' | '/app'

const HOME: Record<Exclude<ViewerStatus, 'anonymous'>, Destination> = {
  'needs-onboarding': '/onboarding',
  ready: '/app',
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
