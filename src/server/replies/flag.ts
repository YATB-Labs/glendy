import { env } from 'cloudflare:workers'
import { FEATURE_FLAGS } from '#/lib/feature-flags'
import { getServerPostHog } from '#/server/posthog'

const { posthogKey, workerVar } = FEATURE_FLAGS.commentAutoReply

const localOverride = () => String(env[workerVar]) === 'true'

// System work has no viewer. Keep processing existing connections when the flag provider is configured.
export const commentAutoReplyEnabled = () => localOverride() || Boolean(getServerPostHog())

export async function commentAutoReplyEnabledForUser(userId: string | undefined): Promise<boolean> {
  if (localOverride()) return true
  if (!userId) return false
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
