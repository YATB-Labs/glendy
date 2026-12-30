// What publishing needs from each platform, and the registry of platforms that can publish.
import type { z } from 'zod'
import type { PublishError } from '#/lib/publish'
import { ExpectedError } from '#/server/expected-error'
import { neededScopes } from '#/server/social/features'
import { tiktokRefresh } from '#/server/social/tiktok'
import { getAccessToken } from '#/server/social/tokens'
import { PlatformError, type Platform, type SocialAccountId, type TokenSet } from '#/server/social/types'
import { youtubeRefresh } from '#/server/social/youtube'
import type { MediaView } from './media'

export type JobForRun = {
  id: string
  brandId: string
  platform: Platform
  socialAccountId: SocialAccountId
  /** TikTok union_id, Instagram account id, Facebook Page id. */
  platformAccountId: string
  handle: string | null
  /** What the job posts, in order: one file, or the slides of a carousel. */
  media: MediaView[]
  caption: string
  /** As saved: JSON text that the publisher's `settings` schema accepted. */
  settings: string
}

type Scalar = string | number | boolean | null
/** What a step may return: a scalar or a flat record. Flat, because Workflows' Serializable type can't take recursion. */
export type Json = Scalar | { [key: string]: Scalar }

/** The Workflow's tools, for a platform's `run`. Each `do` is one durable step: its result is saved, so a
 *  restarted run skips the steps that already finished. */
export type PublishContext = {
  job: JobForRun
  /** Runs `fn` as a step with a fresh access token. A transient error is retried, unless `once` is set:
   *  for a call that creates the post, where a retry could post twice and an unclear error leaves the job
   *  unconfirmed. `mayPost` is for such a call that can tell on a retry whether the first one went through: an
   *  unclear error leaves the job unconfirmed too, but only once the retries run out. */
  do: <T extends Json>(name: string, fn: (token: string) => Promise<T>, options?: { once?: boolean; mayPost?: boolean }) => Promise<T>
  /** Records progress the publish page shows, and the platform's id for the attempt as soon as it exists. */
  progress: (status: 'uploading' | 'processing', remoteId?: string) => Promise<void>
  /** Calls `check` until it returns a value, with a pause between calls. Gives up as `timed_out`, unconfirmed. */
  poll: <T extends Json>(name: string, check: (token: string) => Promise<T | null>) => Promise<T>
}

export type Published = { platformPostId: string | null; permalink: string | null }

export type Publisher = {
  /** The granted scope that lets Glendy post for the account. */
  scope: string
  settings: z.ZodType
  /** Whether a reconnect would ask for `scope` now. When it wouldn't, an account without it shows as unsupported
   *  rather than asking the creator to reconnect. */
  scopeRequested?: () => boolean
  /** The platform is still reviewing Glendy's app, so nothing may post to it yet. */
  inReview?: () => boolean
  /** A person must approve each post in the web app, so an agent can't post to it. */
  creatorOnly?: boolean
  /** Checks a request with the platform before the job exists, so the creator hears about a problem at once. What the
   *  platform takes of the files is checked before, by whatAccountGets (src/lib/publish-rules.ts). */
  check?: (token: string, request: { media: MediaView[]; caption: string; settings: unknown }) => Promise<PublishError | null>
  run: (ctx: PublishContext) => Promise<Published>
}

/** A failure a publisher reports. `definite: true` is the platform's own verdict that there is no post (TikTok
 *  FAILED, an Instagram container ERROR); `definite: false` means it may have one. Unset, the step's place
 *  relative to the posting call decides (failureFor in workflow.ts). */
export class PublishFailure extends ExpectedError {
  constructor(
    readonly code: PublishError,
    readonly detail: { platformError?: string | null; definite?: boolean } = {},
  ) {
    super(code)
  }
}

/** A PlatformError from a call made before anything was posted. */
export function errorFor(error: unknown): PublishError {
  if (!(error instanceof PlatformError)) return 'unknown'
  switch (error.kind) {
    case 'auth_invalid':
      return 'needs_reauth'
    case 'scope_missing':
      return 'missing_scope'
    case 'rate_limited':
      return 'rate_limited'
    case 'transient':
      return 'platform_unavailable'
    case 'bad_response':
    case 'not_professional':
    case 'no_pages':
      return 'platform_rejected'
  }
}

/** A working access token for the account. Meta tokens never expire, so its platforms never refresh. */
const refresh = async (platform: Platform, tokens: TokenSet) => {
  if (platform === 'tiktok') return tiktokRefresh(tokens)
  if (platform === 'youtube') return youtubeRefresh(tokens)
  throw new PlatformError('auth_invalid', { code: 'no_refresh' })
}

/** `scope`: what the call needs; only a connection whose grant holds it is used (see getAccessToken). */
export const publishToken = (accountId: SocialAccountId, scope?: string) =>
  getAccessToken(accountId, refresh, Date.now, scope ? [scope] : [], scope ? 'publish' : undefined)

/** A token from a connection granted "View posts", for reading the account's posts and their files. */
export const viewToken = (accountId: SocialAccountId, platform: Platform) =>
  getAccessToken(accountId, refresh, Date.now, neededScopes(platform, ['view']), 'view')
