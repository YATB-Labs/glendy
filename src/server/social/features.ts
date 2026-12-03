// What a connect asks for (docs/design/connected-accounts.md, "Choosing what glendy may do"): the features the user
// picks and the scopes each one needs on each platform. The only place that maps features to scopes.
import { env } from 'cloudflare:workers'
import type { ConnectFeature } from '#/lib/connect'
import { commentAutoReplyEnabled } from '#/server/replies/flag'
import { TIKTOK_SCOPES, tiktokPublishEnabled } from './tiktok'
import type { Platform } from './types'

/** The scopes each feature needs. `view` is required: every connect imports the account's profile and posts. */
export const FEATURE_SCOPES = {
  tiktok: { view: TIKTOK_SCOPES, publish: ['video.publish'] },
  instagram: {
    view: ['instagram_basic', 'instagram_manage_insights'],
    publish: ['instagram_content_publish'],
    replies: ['instagram_manage_comments', 'instagram_manage_messages'],
  },
  facebook: {
    view: ['pages_show_list', 'pages_read_engagement', 'business_management'],
    publish: ['pages_manage_posts'],
  },
} as const satisfies Record<Platform, { view: readonly string[] } & Partial<Record<ConnectFeature, readonly string[]>>>

/** Scopes asked for beyond what a feature needs: TikTok's video.upload comes with Direct Post, so the grant covers
 *  every Content Posting scope the app has, but posting works without it. */
const EXTRA: Partial<Record<Platform, Partial<Record<ConnectFeature, readonly string[]>>>> = { tiktok: { publish: ['video.upload'] } }

const scopesOf = (platform: Platform, feature: ConnectFeature): readonly string[] =>
  (FEATURE_SCOPES[platform] as Partial<Record<ConnectFeature, readonly string[]>>)[feature] ?? []

/** The scopes the features need. Health and capabilities compare the grant with these. */
export const neededScopes = (platform: Platform, features: readonly ConnectFeature[]) => [
  ...new Set(features.flatMap((f) => scopesOf(platform, f))),
]

/** The scopes a connect asks the platform for. A grant is recorded only within these. */
export const requestedScopes = (platform: Platform, features: readonly ConnectFeature[]) => [
  ...new Set(features.flatMap((f) => [...scopesOf(platform, f), ...(EXTRA[platform]?.[f] ?? [])])),
]

/** Whether the scopes hold everything a feature needs. */
export const hasFeature = (platform: Platform, feature: ConnectFeature, scopes: readonly string[]) =>
  scopesOf(platform, feature).length > 0 && scopesOf(platform, feature).every((s) => scopes.includes(s))

/** Comment auto-replies can be offered: the flag is on and the Meta replies login configuration exists. */
export const repliesAvailable = () => commentAutoReplyEnabled() && Boolean(env.META_INSTAGRAM_REPLIES_CONFIG_ID)

/** The features a connect to the platform can offer right now. */
export function availableFeatures(platform: Platform): ConnectFeature[] {
  const publish = platform === 'tiktok' ? tiktokPublishEnabled() : true
  return ['view', ...(publish ? (['publish'] as const) : []), ...(platform === 'instagram' && repliesAvailable() ? (['replies'] as const) : [])]
}

/** What a connection made before features were recorded asked for: view, plus publish if it holds the publish grant.
 *  So an old connection stays as healthy as it was. */
export const legacyFeatures = (platform: Platform, scopes: readonly string[]): ConnectFeature[] => [
  'view',
  ...(hasFeature(platform, 'publish', scopes) ? (['publish'] as const) : []),
  ...(hasFeature(platform, 'replies', scopes) ? (['replies'] as const) : []),
]
