// Social account domain types (docs/design/creator-profile-onboarding.md 3.5). Grows as each PR needs a type.
import { ExpectedError } from '#/server/expected-error'
import type { PLATFORMS, POST_MEDIA_TYPES, POST_SURFACES } from '#/server/db/schema'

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
export class PlatformError extends ExpectedError {
  constructor(
    readonly kind:
      | 'auth_invalid'
      | 'scope_missing'
      | 'rate_limited'
      | 'not_professional'
      | 'no_pages'
      | 'transient'
      | 'bad_response',
    // `message`: the platform's own words, for telling refusals apart. Never shown, and logged only through
    // platformError() in src/server/log.ts, which redacts it.
    readonly detail: {
      retryAt?: Date
      logId?: string
      code?: string | number
      subcode?: number
      message?: string
      /** Meta's error type, such as OAuthException. */
      type?: string
      httpStatus?: number
      /** Meta's own is_transient. It doesn't say whether the call took effect. */
      isTransient?: boolean
      /** No answer came: what fetch failed with, such as TimeoutError. */
      network?: string
    } = {},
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
  bio: string | null
  profileUrl: string | null
  isVerified: boolean | null
  followerCount: number | null
  followingCount: number | null
  likesCount: number | null
  postCount: number | null
}

export type PostMetrics = {
  /** On Instagram, viewCount, likeCount and commentCount are totals: Instagram, Facebook and ads. */
  viewCount: number | null
  likeCount: number | null
  commentCount: number | null
  shareCount: number | null
  /** Instagram insights only. */
  saveCount: number | null
  reach: number | null
  /** Instagram posts only: the counts on Instagram alone, and the views on Facebook, null when it isn't shared there. */
  instagramViewCount: number | null
  instagramLikeCount: number | null
  instagramCommentCount: number | null
  facebookViewCount: number | null
}

/** A post as the official API lists it: identity, content details, a short-lived cover URL, and its metrics now. */
export type PlatformPost = {
  platformPostId: string
  permalink: string
  mediaType: (typeof POST_MEDIA_TYPES)[number]
  /** Instagram's feed or reel. Null elsewhere. */
  surface: (typeof POST_SURFACES)[number] | null
  title: string | null
  caption: string | null
  durationMs: number | null
  width: number | null
  height: number | null
  embedUrl: string | null
  isAiGenerated: boolean | null
  postedAt: Date
  cover: { url: string; expiresAt: Date } | null
  metrics: PostMetrics
}

/** One page of an account's posts, newest first. `next` is null on the last page. */
export type PostPage = { posts: PlatformPost[]; next: string | null }

/** A completed code exchange: the tokens plus the scopes the user actually granted. */
export type Grant = { tokens: TokenSet; scopes: string[] }
