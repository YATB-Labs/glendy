// AccountSyncWorkflow (docs/design/creator-profile-onboarding.md 5.2): the profile, then every page of posts
// and their covers, each page its own step so a failure resumes at the page that failed.
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers'
import { NonRetryableError } from 'cloudflare:workflows'
import { standIn } from '#/server/posthog'
import { metaInstagramAccount, metaInstagramPosts, metaPage, metaPagePosts } from '#/server/social/meta'
import { tiktokListPosts, tiktokProfile, tiktokRefresh } from '#/server/social/tiktok'
import { BASE_SCOPES, hasFeature, neededScopes } from '#/server/social/features'
import { getAccessToken } from '#/server/social/tokens'
import { sweepDeletedChannel } from '#/server/social/youtube-data'
import { youtubeListPosts, youtubeProfile, youtubeRefresh } from '#/server/social/youtube'
import {
  PlatformError,
  type Platform,
  type PlatformProfile,
  type PostPage,
  type SocialAccountId,
  type TokenSet,
} from '#/server/social/types'
import { storeAvatar } from './avatars'
import { storeCovers } from './covers'
import { markSyncFailed, markSynced, savePostPage, saveProfile, syncTarget } from './store'

export type AccountSyncParams = { accountId: SocialAccountId }

/** What a sync needs from each platform. `id` is the account's platform id (Instagram account id, Page id). `scopes`
 *  is what the sync's token is sure to hold (`need`), so a read stays within it. */
type SyncClient = {
  profile: (accessToken: string, id: string, scopes: readonly string[]) => Promise<PlatformProfile>
  posts: (accessToken: string, id: string, cursor: string | null) => Promise<PostPage>
  refresh: (tokens: TokenSet) => Promise<TokenSet>
}

// Meta system user tokens never expire, so getAccessToken never asks to refresh them.
const noRefresh = () => Promise.reject(new PlatformError('auth_invalid', { code: 'no_refresh' }))

const SYNC: Record<Platform, SyncClient> = {
  tiktok: {
    profile: (token, _id, scopes) => tiktokProfile(token, scopes),
    posts: (token, _id, cursor) => tiktokListPosts(token, cursor),
    refresh: tiktokRefresh,
  },
  instagram: { profile: metaInstagramAccount, posts: metaInstagramPosts, refresh: noRefresh },
  facebook: { profile: metaPage, posts: metaPagePosts, refresh: noRefresh },
  youtube: {
    profile: async (token) => {
      const channel = await youtubeProfile(token)
      if (!channel) throw new PlatformError('bad_response', { code: 'no_channel' })
      return channel
    },
    posts: (token, _id, cursor) => youtubeListPosts(token, cursor),
    refresh: youtubeRefresh,
  },
}

const RETRY = { retries: { limit: 5, delay: '30 seconds', backoff: 'exponential' } } as const

/** Lets Workflows retry what can pass on its own, and ends the run on anything else. */
async function platformCall<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call()
  } catch (error) {
    if (error instanceof PlatformError && (error.kind === 'transient' || error.kind === 'rate_limited')) throw error
    // shortcut: auth and scope errors end the run; PR 9 moves the connection to needs_reauth and records the error.
    throw standIn(new NonRetryableError(error instanceof PlatformError ? error.kind : String(error)), error)
  }
}

/** The ledger's short code for what ended a sync. PlatformError's message is its kind, and a retried step's error keeps
 *  only that message, so a lowercase_snake message is a kind; anything else is `unknown`, never free text. */
const errorCode = (error: unknown) =>
  error instanceof PlatformError ? error.kind : error instanceof Error && /^[a-z_]+$/.test(error.message) ? error.message : 'unknown'

export class AccountSyncWorkflow extends WorkflowEntrypoint<Env, AccountSyncParams> {
  /** The instance id is the account_sync row's id: the row records how the run ended, and the instance still ends errored. */
  async run(event: WorkflowEvent<AccountSyncParams>, step: WorkflowStep) {
    try {
      return await this.sync(event, step)
    } catch (error) {
      await step.do('failed', () => markSyncFailed(event.instanceId, errorCode(error)))
      throw error
    } finally {
      await step.do('sweep', () => sweepDeletedChannel(event.payload.accountId))
    }
  }

  private async sync(event: WorkflowEvent<AccountSyncParams>, step: WorkflowStep) {
    const { accountId } = event.payload
    // The instance's start time, the same on every retry, so a retried step rewrites its snapshots.
    const capturedAt = event.timestamp
    const target = await step.do('account', () => syncTarget(accountId))
    const client = SYNC[target.platform]
    // Posts and their metrics are "View posts": a sync reads them only when one connection was granted it, and only
    // with that grant's token. Otherwise it reads who the account is, with any connection's token. Every read stays
    // within `need`, which the token is guaranteed to hold.
    const views = target.grants.some((scopes) => hasFeature(target.platform, 'view', scopes))
    const need = views ? neededScopes(target.platform, ['view']) : [...BASE_SCOPES[target.platform]]
    const token = () => getAccessToken(accountId, (_, tokens) => client.refresh(tokens), Date.now, need, views ? 'view' : undefined)

    await step.do('profile', RETRY, () =>
      platformCall(async () => {
        const profile = await client.profile(await token(), target.platformAccountId, need)
        await saveProfile(accountId, profile, capturedAt, views)
        await storeAvatar(accountId, profile.avatarUrl, capturedAt)
      }),
    )
    let cursor: string | null = null
    let posts = 0
    for (let n = 0; views && (n === 0 || cursor); n++) {
      const page: { next: string | null; count: number } = await step.do(`page:${n}`, RETRY, () =>
        platformCall(async () => {
          const { posts: batch, next } = await client.posts(await token(), target.platformAccountId, cursor)
          await savePostPage(accountId, target.platform, batch, capturedAt)
          await storeCovers(accountId, batch.map((p) => p.platformPostId))
          return { next, count: batch.length }
        }),
      )
      cursor = page.next
      posts += page.count
    }
    await step.do('finish', () => markSynced(accountId, event.instanceId, posts))
    return { posts }
  }
}
