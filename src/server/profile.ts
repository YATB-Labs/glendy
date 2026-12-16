import { eq } from 'drizzle-orm'
import { ensureWelcomeCredit } from './billing/wallet'
import { ownedBrand } from './brands'
import { db } from './db/client'
import { profile } from './db/schema'

/** Finishes onboarding. Connecting an account is optional: the creator can connect one later under Accounts. */
export async function finishOnboarding(actor: { userId: string }) {
  if (!(await ownedBrand(actor.userId))) return { ok: false as const, error: 'no_brand' as const }
  const updated = await db
    .update(profile)
    .set({ onboardingCompletedAt: new Date(), updatedAt: new Date() })
    .where(eq(profile.userId, actor.userId))
    .returning({ userId: profile.userId })
  if (updated.length > 0) {
    await ensureWelcomeCredit(actor.userId)
    return { ok: true as const }
  }
  return { ok: false as const, error: 'no_profile' as const }
}
