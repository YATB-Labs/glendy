// Social account domain types (docs/design/creator-profile-onboarding.md 3.5). Grows as each PR needs a type.
import type { PLATFORMS } from '#/server/db/schema'

export type Platform = (typeof PLATFORMS)[number]

type Id<B extends string> = string & { readonly __brand: B }
export type SocialAccountId = Id<'SocialAccountId'>
export type ConnectionId = Id<'ConnectionId'>

export type TokenSet = {
  accessToken: string
  /** Null for Facebook Page tokens, which don't expire. */
  accessExpiresAt: Date | null
  /** Null for Instagram, which refreshes the access token itself. */
  refreshToken: string | null
  refreshExpiresAt: Date | null
}

/** The only error platform code throws. Sync maps `kind` to a connection state in one switch. */
export class PlatformError extends Error {
  constructor(
    readonly kind:
      | 'auth_invalid'
      | 'scope_missing'
      | 'rate_limited'
      | 'not_professional'
      | 'no_pages'
      | 'transient'
      | 'bad_response',
    readonly detail: { retryAt?: Date; logId?: string; code?: string | number } = {},
  ) {
    super(kind)
  }
}

/** Who a token belongs to, as the platform reports it. */
export type PlatformProfile = {
  /** TikTok union_id, Instagram user_id, Facebook Page id: the same across apps. */
  platformAccountId: string
  /** The per-app id that webhooks send. Null for Facebook Pages. */
  appUserId: string | null
  handle: string | null
  displayName: string | null
  avatarUrl: string | null
  followerCount: number | null
}

/** A completed code exchange: the tokens plus the scopes the user actually granted. */
export type Grant = { tokens: TokenSet; scopes: string[] }
