import { env } from 'cloudflare:workers'
import { eq } from 'drizzle-orm'
import { FEATURE_FLAGS } from '#/lib/feature-flags'
import { db } from '#/server/db/client'
import { user } from '#/server/db/schema'
import { getServerPostHog } from '#/server/posthog'

export type PostHogFlag = { [K in keyof typeof FEATURE_FLAGS]: (typeof FEATURE_FLAGS)[K] extends { posthogKey: string } ? K : never }[keyof typeof FEATURE_FLAGS]

/** The flag's Worker variable, which turns it on for everyone. */
export const flagOverride = (flag: PostHogFlag) => String(env[FEATURE_FLAGS[flag].workerVar]) === 'true'

/** Whether a PostHog flag is on for the user. Anything but a clear yes is off: no user, no PostHog, no such flag, an error. */
export async function flagEnabledForUser(flag: PostHogFlag, userId: string | undefined): Promise<boolean> {
  if (flagOverride(flag)) return true
  const posthog = getServerPostHog()
  if (!userId || !posthog) return false
  const { posthogKey } = FEATURE_FLAGS[flag]
  try {
    const owner = await db.select({ email: user.email, emailVerified: user.emailVerified }).from(user).where(eq(user.id, userId)).get()
    const flags = await posthog.evaluateFlags(userId, {
      flagKeys: [posthogKey],
      // Always sent, even empty: it replaces an `email` stored in PostHog, which anyone can set on their own profile.
      personProperties: { glendy_user_id: userId, email: owner?.emailVerified ? owner.email : '' },
    })
    return flags.getFlag(posthogKey, { sendFeatureFlagEvents: false }) === true
  } catch {
    return false
  }
}
