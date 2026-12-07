import { env } from 'cloudflare:workers'
import { getServerPostHog } from '#/server/posthog'

const FLAG_KEY = 'comment-auto-reply'

const localOverride = () => String(env.COMMENT_AUTO_REPLY_ENABLED) === 'true'

// System work has no viewer. Keep processing existing connections when the flag provider is configured.
export const commentAutoReplyEnabled = () => localOverride() || Boolean(getServerPostHog())

export async function commentAutoReplyEnabledForUser(userId: string | undefined): Promise<boolean> {
  if (localOverride()) return true
  if (!userId) return false
  try {
    const flags = await getServerPostHog()?.evaluateFlags(userId, {
      flagKeys: [FLAG_KEY],
      personProperties: { glendy_user_id: userId },
    })
    return flags?.getFlag(FLAG_KEY, { sendFeatureFlagEvents: false }) === true
  } catch {
    return false
  }
}
