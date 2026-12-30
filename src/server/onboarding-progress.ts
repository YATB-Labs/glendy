// Where a user is in onboarding, and the two things they finish there that save nothing else: the welcome story and the connect step.
import { eq, isNull } from 'drizzle-orm'
import { z } from 'zod'
import { deriveStep, resumePage, type OnboardingMilestones } from '#/lib/access'
import { WELCOME_SCREENS } from '#/lib/welcome-story'
import { ownedBrand } from './brands'
import { db } from './db/client'
import { onboardingProgress, profile } from './db/schema'
import { hasVerifiedAgent } from './mcp/oauth'
import { captureUserEvent } from './posthog'
import { listLiveConnections } from './social/connections'

type Actor = { userId: string }

const welcomeScreen = z.enum(WELCOME_SCREENS.map((s) => s.id))

/** Which milestones the user has finished, the page to resume on, and the story screen they last saw. */
export async function onboardingStatus(actor: Actor) {
  const [person, brand, agent] = await Promise.all([db.select().from(profile).where(eq(profile.userId, actor.userId)).get(), ownedBrand(actor), hasVerifiedAgent(actor)])
  // Someone who left their last team makes a new one before the app opens.
  if (person?.onboardingCompletedAt && brand) return { finished: true as const, displayName: person.displayName, agentConnected: agent }

  const [progress, connections] = await Promise.all([
    db.select().from(onboardingProgress).where(eq(onboardingProgress.userId, actor.userId)).get(),
    brand ? listLiveConnections(brand.id) : [],
  ])
  const done: OnboardingMilestones = {
    // Whoever saved About you before the story was required, or joined by an invite, is past it.
    welcome: Boolean(progress?.welcomeCompletedAt || person),
    you: Boolean(person),
    brand: Boolean(brand),
    connect: Boolean(progress?.connectPassedAt) || connections.length > 0,
    agent,
  }
  return {
    finished: false as const,
    done,
    step: deriveStep({ hasProfile: done.you, hasBrand: done.brand }),
    resume: resumePage(done),
    welcomeScreen: welcomeScreen.safeParse(progress?.welcomeScreen).data ?? null,
  }
}

export const saveWelcomeScreenInput = z.object({ screen: welcomeScreen })

/** Remembers the story screen the user is on, so that they come back to it on any device. */
export async function saveWelcomeScreen(actor: Actor, { screen }: z.output<typeof saveWelcomeScreenInput>) {
  await db
    .insert(onboardingProgress)
    .values({ userId: actor.userId, welcomeScreen: screen })
    .onConflictDoUpdate({ target: onboardingProgress.userId, set: { welcomeScreen: screen, updatedAt: new Date() } })
  return { ok: true as const }
}

/** Finishes the welcome story, which opens About you. A repeat changes nothing. */
export async function completeWelcome(actor: Actor) {
  const now = new Date()
  const first = await db
    .insert(onboardingProgress)
    .values({ userId: actor.userId, welcomeCompletedAt: now })
    .onConflictDoUpdate({ target: onboardingProgress.userId, set: { welcomeCompletedAt: now, updatedAt: now }, setWhere: isNull(onboardingProgress.welcomeCompletedAt) })
    .returning({ userId: onboardingProgress.userId })
  if (first.length > 0) captureUserEvent(actor.userId, { event: 'welcome_finished', properties: { outcome: 'completed' } })
  return { ok: true as const }
}

/** Leaves the connect step, with an account connected or not. A repeat changes nothing. */
export async function passConnectStep(actor: Actor) {
  if (!(await ownedBrand(actor))) return { ok: false as const, error: 'no_brand' as const }
  const now = new Date()
  await db
    .insert(onboardingProgress)
    .values({ userId: actor.userId, connectPassedAt: now })
    .onConflictDoUpdate({ target: onboardingProgress.userId, set: { connectPassedAt: now, updatedAt: now }, setWhere: isNull(onboardingProgress.connectPassedAt) })
  return { ok: true as const }
}
