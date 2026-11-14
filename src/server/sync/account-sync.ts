// AccountSyncWorkflow (docs/design/creator-profile-onboarding.md 5.2): the profile, then every page of posts
// and their covers, each page its own step so a failure resumes at the page that failed.
// TikTok is the only platform so far.
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers'
import { NonRetryableError } from 'cloudflare:workflows'
import { tiktokListPosts, tiktokProfile, tiktokRefresh } from '#/server/social/tiktok'
import { getAccessToken } from '#/server/social/tokens'
import { PlatformError, type SocialAccountId } from '#/server/social/types'
import { storeCovers } from './covers'
import { markSynced, savePostPage, saveProfile } from './store'

export type AccountSyncParams = { accountId: SocialAccountId }

const RETRY = { retries: { limit: 5, delay: '30 seconds', backoff: 'exponential' } } as const

/** Lets Workflows retry what can pass on its own, and ends the run on anything else. */
async function platformCall<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call()
  } catch (error) {
    if (error instanceof PlatformError && (error.kind === 'transient' || error.kind === 'rate_limited')) throw error
    // shortcut: auth and scope errors end the run; PR 9 moves the connection to needs_reauth and records the error.
    throw new NonRetryableError(error instanceof PlatformError ? error.kind : String(error))
  }
}

export class AccountSyncWorkflow extends WorkflowEntrypoint<Env, AccountSyncParams> {
  async run(event: WorkflowEvent<AccountSyncParams>, step: WorkflowStep) {
    const { accountId } = event.payload
    // The instance's start time, the same on every retry, so a retried step rewrites its snapshots.
    const capturedAt = event.timestamp
    const token = () => getAccessToken(accountId, (_, tokens) => tiktokRefresh(tokens))

    await step.do('profile', RETRY, () =>
      platformCall(async () => saveProfile(accountId, await tiktokProfile(await token()), capturedAt)),
    )
    let cursor: string | null = null
    let posts = 0
    for (let n = 0; n === 0 || cursor; n++) {
      const page: { next: string | null; count: number } = await step.do(`page:${n}`, RETRY, () =>
        platformCall(async () => {
          const { posts: batch, next } = await tiktokListPosts(await token(), cursor)
          await savePostPage(accountId, batch, capturedAt)
          await storeCovers(accountId, batch.map((p) => p.platformPostId))
          return { next, count: batch.length }
        }),
      )
      cursor = page.next
      posts += page.count
    }
    await step.do('finish', () => markSynced(accountId))
    return { posts }
  }
}
