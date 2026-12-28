import { env } from 'cloudflare:workers'
import { FEATURE_FLAGS } from '#/lib/feature-flags'
import { getServerPostHog } from '#/server/posthog'

export type PostHogFlag = { [K in keyof typeof FEATURE_FLAGS]: (typeof FEATURE_FLAGS)[K] extends { posthogKey: string } ? K : never }[keyof typeof FEATURE_FLAGS]

/** The flag's Worker variable, which turns it on for everyone. */
export const flagOverride = (flag: PostHogFlag) => String(env[FEATURE_FLAGS[flag].workerVar]) === 'true'

/** Whether a PostHog flag is on for the user. Anything but a clear yes is off: no user, no PostHog, no such flag, an error. */
export async function flagEnabledForUser(flag: PostHogFlag, userId: string | undefined): Promise<boolean> {
  if (flagOverride(flag)) return true
  if (!userId) return false
  const { posthogKey } = FEATURE_FLAGS[flag]
  try {
    const flags = await getServerPostHog()?.evaluateFlags(userId, {
      flagKeys: [posthogKey],
      personProperties: { glendy_user_id: userId },
    })
    return flags?.getFlag(posthogKey, { sendFeatureFlagEvents: false }) === true
  } catch {
    return false
  }
}
