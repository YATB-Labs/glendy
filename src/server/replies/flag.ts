import { flagEnabledForUser, flagOverride } from '#/server/feature-flags'
import { getServerPostHog } from '#/server/posthog'

// System work has no viewer. Keep processing existing connections when the flag provider is configured.
export const commentAutoReplyEnabled = () => flagOverride('commentAutoReply') || Boolean(getServerPostHog())

export const commentAutoReplyEnabledForUser = (userId: string | undefined) => flagEnabledForUser('commentAutoReply', userId)
