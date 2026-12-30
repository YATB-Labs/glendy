import { env } from 'cloudflare:workers'
import { createServerFn } from '@tanstack/react-start'
import type { Viewer } from '#/lib/access'
import { googleEnabled } from './auth'
import { onboardingStatus } from './onboarding-progress'
import { verifiedUser } from './session'

async function loadViewer(): Promise<Viewer> {
  // Fresh, so a session that a new password ended is signed out on its next page, not when its cookie cache runs out.
  const user = await verifiedUser({ fresh: true })
  if (!user) return { status: 'anonymous' }
  const status = await onboardingStatus({ userId: user.id })
  if (status.finished) return { status: 'ready', agentConnected: status.agentConnected, userId: user.id, email: user.email, displayName: status.displayName }
  const { step, resume, welcomeScreen } = status
  return { status: 'needs-onboarding', step, resume, welcomeScreen, userId: user.id, email: user.email, name: user.name }
}

export const getViewer = createServerFn({ method: 'GET' }).handler(loadViewer)

/** Who is signed in, for pages that load no viewer. */
export const getUserId = createServerFn({ method: 'GET' }).handler(async () => (await verifiedUser())?.id ?? null)

export const getPublicConfig = createServerFn({ method: 'GET' }).handler(() => ({
  turnstileSiteKey: env.TURNSTILE_SITE_KEY,
  googleEnabled,
}))
