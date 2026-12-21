// Reply rules (docs/design/auto-replies.md, "Rules"): create, edit, pause, resume and delete a brand's rules, read one
// for the editor, and list the posts a rule can target. functions.ts is the adapter.
import { and, desc, eq, inArray, isNull, lt, ne, or, sql } from 'drizzle-orm'
import { z } from 'zod'
import {
  platformId,
  REPLY_RULE_STATUSES,
  replyRuleContent,
  savedKeywords,
  type ReplyRuleContent,
  type ReplyRuleError,
} from '#/lib/replies'
import { requireBrand } from '#/server/brands'
import { db } from '#/server/db/client'
import { post, publishJob, replyAnswered, replyEvent, replyRule, socialConnection } from '#/server/db/schema'
import type { Actor } from '#/server/social/connect'
import { grantedScopes, hasFeature, viewGranted } from '#/server/social/features'
import { commentAutoReplyEnabledForUser } from './flag'
import { isUnique, resolveNextPosts } from './next-post'
import { canRemoveReplyWatermark } from './watermark'

type Result<T> = ({ ok: true } & T) | { ok: false; error: ReplyRuleError; keyword?: string }
const fail = (error: ReplyRuleError) => ({ ok: false as const, error })

/** The brand's live Instagram connection, if the actor owns the brand and the flag is on. */
async function brandConnection(actor: Actor, brandId: string, connectionId: string) {
  if (!(await commentAutoReplyEnabledForUser(actor.userId)) || !(await requireBrand(actor.userId, brandId))) return undefined
  const row = await db
    .select({
      id: socialConnection.id,
      status: socialConnection.status,
      scopes: socialConnection.scopes,
      accountId: socialConnection.socialAccountId,
    })
    .from(socialConnection)
    .where(
      and(
        eq(socialConnection.id, connectionId),
        eq(socialConnection.brandId, brandId),
        eq(socialConnection.platform, 'instagram'),
        ne(socialConnection.status, 'disconnected'),
      ),
    )
    .get()
  return row && { ...row, scopes: await pickedScopes(row.id, row.scopes) }
}

/** The connection's stored scopes narrowed to the features its user picked (effectiveScopes), as a scopes string. */
const pickedScopes = async (connectionId: string, scopes: string) =>
  (await grantedScopes({ connectionId, platform: 'instagram', scopes })).join(' ')

/**
 * Whether another brand answers this account's comments: one of its live connections to the same account has an
 * active rule. One brand per account, so a comment never gets two answers. A paused rule or a disconnect releases it.
 * shortcut: checked before the write, so two brands activating at the same moment could both pass; the webhook still
 * answers through one of them (the oldest connection), so a person never gets two answers.
 */
async function accountTaken(brandId: string, accountId: string) {
  const other = await db
    .select({ id: replyRule.id })
    .from(replyRule)
    .innerJoin(socialConnection, eq(socialConnection.id, replyRule.connectionId))
    .where(
      and(
        eq(socialConnection.socialAccountId, accountId),
        ne(socialConnection.brandId, brandId),
        ne(socialConnection.status, 'disconnected'),
        eq(replyRule.status, 'active'),
      ),
    )
    .get()
  return Boolean(other)
}

/** Whether a connection can answer comments now: active, with both reply permissions. */
const canReply = (c: { status: string; scopes: string }) => c.status === 'active' && hasFeature('instagram', 'replies', c.scopes.split(' '))

/** The actor's rule, while its connection is live. A disconnected one's rules are gone as far as anyone can see. */
async function ownRule(actor: Actor, ruleId: string) {
  if (!(await commentAutoReplyEnabledForUser(actor.userId))) return undefined
  const row = await db
    .select({ rule: replyRule, status: socialConnection.status, scopes: socialConnection.scopes, accountId: socialConnection.socialAccountId })
    .from(replyRule)
    .innerJoin(socialConnection, eq(socialConnection.id, replyRule.connectionId))
    .where(and(eq(replyRule.id, ruleId), ne(socialConnection.status, 'disconnected')))
    .get()
  return row && (await requireBrand(actor.userId, row.rule.brandId)) ? { ...row, scopes: await pickedScopes(row.rule.connectionId, row.scopes) } : undefined
}

/** The posts a rule answers on. Two rules overlap only with the same scope. */
type Scope = Pick<typeof replyRule.$inferSelect, 'connectionId' | 'target' | 'mediaId'>

/** The rules for the same posts. */
const rulesFor = ({ connectionId, target, mediaId }: Scope) =>
  db
    .select({ id: replyRule.id, keywords: replyRule.keywords })
    .from(replyRule)
    .where(and(eq(replyRule.connectionId, connectionId), eq(replyRule.target, target), mediaId ? eq(replyRule.mediaId, mediaId) : isNull(replyRule.mediaId)))

/** A keyword another rule for the same posts already has, paused ones included so resuming never makes an overlap. A
 *  post's rules override the all-posts ones on purpose, so the two are never compared. */
function takenKeyword(others: { keywords: string[] }[], rule: ReplyRuleContent) {
  const taken = new Set(others.flatMap((r) => r.keywords))
  return savedKeywords(rule.trigger, rule.keywords).find((k) => taken.has(k))
}

/** takenKeyword as a condition on the write itself, so two concurrent saves can't both take a keyword. */
const keywordClash = ({ connectionId, target, mediaId }: Scope, ruleId: string, rule: ReplyRuleContent) => sql`EXISTS (
  SELECT 1 FROM reply_rule other, json_each(other.keywords) k
  WHERE other.connection_id = ${connectionId} AND other.target = ${target} AND other.media_id IS ${mediaId} AND other.id <> ${ruleId}
    AND k.value IN (SELECT value FROM json_each(${JSON.stringify(savedKeywords(rule.trigger, rule.keywords))})))`

/** Two Any comment rules for the same posts: the unique indexes refuse the second. */
const anyCommentTaken = ({ target }: Scope) => fail(`${target}_taken`)

const content = (input: ReplyRuleContent) => {
  const askFirst = input.dmMode === 'button'
  return {
    trigger: input.trigger,
    keywords: savedKeywords(input.trigger, input.keywords),
    excludeKeywords: savedKeywords('keywords', input.excludeKeywords),
    publicReplies: input.publicReplies,
    dmText: input.dmText,
    linkUrl: input.dmText ? input.linkUrl : null,
    dmMode: input.dmMode,
    // Ask first's parts only with Ask first.
    dmButtonLabel: askFirst ? input.dmButtonLabel : null,
    linkDmText: askFirst ? input.linkDmText : null,
    linkButtonLabel: askFirst ? input.linkButtonLabel : null,
    watermark: input.watermark,
  }
}

/** Whether the brand may save this rule's watermark choice: turning it off needs a paid plan. */
const watermarkAllowed = async (brandId: string, rule: ReplyRuleContent) => rule.watermark || (await canRemoveReplyWatermark(brandId))

const target = z.discriminatedUnion('target', [
  z.object({ target: z.literal('all_posts') }),
  z.object({ target: z.literal('next_post') }),
  z.object({ target: z.literal('post'), mediaId: platformId }),
])

export const createReplyRuleInput = z.object({
  brandId: z.string().min(1),
  connectionId: z.string().min(1),
  rule: z.intersection(target, replyRuleContent),
})

/**
 * A new rule, on. Its connection must be able to answer comments (`replies_off` otherwise), and only a brand with a paid
 * plan can turn the watermark off (`plan_required`). All posts, each single post, and the next post take any number of
 * rules, with no keyword in two of them (`keyword_taken`) and one for any comment (`all_posts_taken`, `post_taken`,
 * `next_post_taken`), so a double submit makes one rule. The next post needs "View posts" (`view_off`).
 */
export async function createReplyRule(actor: Actor, input: z.input<typeof createReplyRuleInput>): Promise<Result<{ id: string }>> {
  const { brandId, connectionId, rule } = createReplyRuleInput.parse(input)
  const connection = await brandConnection(actor, brandId, connectionId)
  if (!connection) return fail('not_found')
  if (!canReply(connection)) return fail('replies_off')
  if (await accountTaken(brandId, connection.accountId)) return fail('account_taken')
  if (!(await watermarkAllowed(brandId, rule))) return fail('plan_required')
  const mediaId = rule.target === 'post' ? rule.mediaId : null
  if (mediaId) {
    // Only a post of this account: a rule for another one could never match. Either one the brand published there
    // itself ("Reply to comments" on it), or an imported one, which reads the account's posts and so needs "View
    // posts" like every such read.
    const published = await db
      .select({ id: publishJob.id })
      .from(publishJob)
      .where(
        and(
          eq(publishJob.brandId, brandId),
          eq(publishJob.socialAccountId, connection.accountId),
          eq(publishJob.platform, 'instagram'),
          eq(publishJob.status, 'published'),
          eq(publishJob.platformPostId, mediaId),
        ),
      )
      .get()
    const imported =
      !published && hasFeature('instagram', 'view', connection.scopes.split(' '))
        ? await db
            .select({ id: post.id })
            .from(post)
            .where(and(eq(post.socialAccountId, connection.accountId), eq(post.platform, 'instagram'), eq(post.platformPostId, mediaId)))
            .get()
        : undefined
    if (!published && !imported) return fail('not_found')
  }
  if (rule.target === 'next_post') {
    if (!hasFeature('instagram', 'view', connection.scopes.split(' '))) return fail('view_off')
    // A rule whose post is already out no longer waits, so it never blocks this one. If Instagram doesn't answer, save anyway.
    await resolveNextPosts(connectionId).catch(() => undefined)
  }
  const scope = { connectionId, target: rule.target, mediaId }
  const id = crypto.randomUUID()
  try {
    // One transaction: a rule whose keyword is taken, by a concurrent create too, never lands.
    const [, undone] = await db.batch([
      db.insert(replyRule).values({
        id,
        brandId,
        connectionId,
        target: rule.target,
        mediaId,
        ...content(rule),
        status: 'active',
        createdByUserId: actor.userId,
        // Milliseconds: the column default stops at seconds, and the older rule answers when keywords tie.
        createdAt: new Date(),
      }),
      db.delete(replyRule).where(and(eq(replyRule.id, id), keywordClash(scope, id, rule))).returning({ id: replyRule.id }),
    ])
    if (undone.length) return { ...fail('keyword_taken'), keyword: takenKeyword(await rulesFor(scope), rule) }
  } catch (error) {
    if (isUnique(error)) return anyCommentTaken(scope)
    throw error
  }
  return { ok: true, id }
}

export const updateReplyRuleInput = z.object({ ruleId: z.string().min(1), rule: replyRuleContent })

/** Changes what a rule says and when. Its account and post stay. Turning the watermark off needs a paid plan. */
export async function updateReplyRule(actor: Actor, input: z.input<typeof updateReplyRuleInput>): Promise<Result<object>> {
  const { ruleId, rule } = updateReplyRuleInput.parse(input)
  const own = await ownRule(actor, ruleId)
  if (!own) return fail('not_found')
  if (!(await watermarkAllowed(own.rule.brandId, rule))) return fail('plan_required')
  try {
    const [saved] = await db
      .update(replyRule)
      .set(content(rule))
      .where(and(eq(replyRule.id, ruleId), sql`NOT ${keywordClash(own.rule, ruleId, rule)}`))
      .returning({ id: replyRule.id })
    if (!saved) {
      const keyword = takenKeyword((await rulesFor(own.rule)).filter((r) => r.id !== ruleId), rule)
      return keyword ? { ...fail('keyword_taken'), keyword } : fail('not_found')
    }
  } catch (error) {
    if (isUnique(error)) return anyCommentTaken(own.rule)
    throw error
  }
  return { ok: true }
}

export const setReplyRuleStatusInput = z.object({ ruleId: z.string().min(1), status: z.enum(REPLY_RULE_STATUSES) })

/** Pauses or resumes a rule. Resuming needs a connection that can answer comments. Idempotent. */
export async function setReplyRuleStatus(actor: Actor, input: z.input<typeof setReplyRuleStatusInput>): Promise<Result<object>> {
  const { ruleId, status } = setReplyRuleStatusInput.parse(input)
  const row = await ownRule(actor, ruleId)
  if (!row) return fail('not_found')
  if (status === 'active' && !canReply(row)) return fail('replies_off')
  if (status === 'active' && (await accountTaken(row.rule.brandId, row.accountId))) return fail('account_taken')
  await db.update(replyRule).set({ status }).where(eq(replyRule.id, ruleId))
  return { ok: true }
}

export const replyRuleIdInput = z.object({ ruleId: z.string().min(1) })

/** Deletes a rule. Its activity goes with it, but for the ids of the comments it answered (reply_answered), so none of
 *  them is ever answered twice. */
export async function deleteReplyRule(actor: Actor, input: z.input<typeof replyRuleIdInput>): Promise<Result<object>> {
  const { ruleId } = replyRuleIdInput.parse(input)
  if (!(await ownRule(actor, ruleId))) return fail('not_found')
  const reached = ['calling', 'sent', 'uncertain'] as const
  await db.batch([
    db
      .insert(replyAnswered)
      .select(
        db
          .select({
            connectionId: replyEvent.connectionId,
            commentId: replyEvent.commentId,
            mediaId: replyEvent.mediaId,
            commenterId: replyEvent.commenterId,
            receivedAt: replyEvent.receivedAt,
          })
          .from(replyEvent)
          .where(and(eq(replyEvent.ruleId, ruleId), or(inArray(replyEvent.replyState, reached), inArray(replyEvent.dmState, reached)))),
      )
      .onConflictDoNothing(),
    db.delete(replyRule).where(eq(replyRule.id, ruleId)),
  ])
  return { ok: true }
}

/** One rule, for the editor. */
export async function getReplyRule(actor: Actor, input: z.input<typeof replyRuleIdInput>) {
  const row = await ownRule(actor, replyRuleIdInput.parse(input).ruleId)
  if (!row) return fail('not_found')
  const { id, brandId, connectionId, target: t, mediaId, trigger, keywords, excludeKeywords, publicReplies, dmText, linkUrl, status } = row.rule
  const { dmMode, dmButtonLabel, linkDmText, linkButtonLabel, watermark } = row.rule
  return {
    ok: true as const,
    rule: { id, brandId, connectionId, target: t, mediaId, trigger, keywords, excludeKeywords, publicReplies, dmText, linkUrl, dmMode, dmButtonLabel, linkDmText, linkButtonLabel, watermark, status },
  }
}

export const listReplyPostsInput = z.object({
  brandId: z.string().min(1),
  connectionId: z.string().min(1),
  /** The last page's `next`. */
  cursor: z
    .string()
    .regex(/^\d{1,15}:[\w-]+$/)
    .optional(),
})
const PAGE = 24

/** The connection's imported Instagram posts, newest first, for picking one post. Needs "View posts", like every read
 *  of an account's posts; without it the list is empty and only "All posts" can be picked. */
export async function listReplyPosts(actor: Actor, input: z.input<typeof listReplyPostsInput>) {
  const { brandId, connectionId, cursor } = listReplyPostsInput.parse(input)
  const connection = await brandConnection(actor, brandId, connectionId)
  if (!connection) return fail('not_found')
  const [at, after] = cursor?.split(':') ?? []
  const rows = await db
    .select({
      postId: post.id,
      mediaId: post.platformPostId,
      caption: post.caption,
      mediaType: post.mediaType,
      permalink: post.permalink,
      postedAt: post.postedAt,
      coverKey: post.coverKey,
    })
    .from(post)
    .innerJoin(socialConnection, eq(socialConnection.socialAccountId, post.socialAccountId))
    .where(
      and(
        eq(socialConnection.id, connectionId),
        eq(post.platform, 'instagram'),
        viewGranted(),
        at && after ? or(lt(post.postedAt, new Date(Number(at))), and(eq(post.postedAt, new Date(Number(at))), lt(post.id, after))) : undefined,
      ),
    )
    .orderBy(desc(post.postedAt), desc(post.id))
    .limit(PAGE + 1)
  const posts = rows.slice(0, PAGE).map(({ coverKey, ...p }) => ({ ...p, hasCover: coverKey !== null }))
  const last = posts.at(-1)
  return { ok: true as const, posts, next: rows.length > PAGE && last?.postedAt ? `${last.postedAt.getTime()}:${last.postId}` : null }
}

/** The brand's rules with their account and post, for /replies. */
export async function brandRules(brandId: string) {
  const rows = await db
    .select({
      id: replyRule.id,
      connectionId: replyRule.connectionId,
      target: replyRule.target,
      mediaId: replyRule.mediaId,
      trigger: replyRule.trigger,
      keywords: replyRule.keywords,
      excludeKeywords: replyRule.excludeKeywords,
      publicReplies: replyRule.publicReplies,
      dmText: replyRule.dmText,
      dmMode: replyRule.dmMode,
      watermark: replyRule.watermark,
      status: replyRule.status,
      postId: post.id,
      caption: post.caption,
      coverKey: post.coverKey,
    })
    .from(replyRule)
    .innerJoin(socialConnection, eq(socialConnection.id, replyRule.connectionId))
    // The post's caption and cover only through "View posts", as everywhere: without it the rule shows as "One post".
    .leftJoin(
      post,
      and(
        eq(post.platform, 'instagram'),
        eq(post.platformPostId, replyRule.mediaId),
        eq(post.socialAccountId, socialConnection.socialAccountId),
        viewGranted(),
      ),
    )
    .where(and(eq(replyRule.brandId, brandId), ne(socialConnection.status, 'disconnected')))
    // Post rules, a post's together, then all-posts rules: keyword rules oldest first, then Any comment.
    .orderBy(sql`${replyRule.target} = 'all_posts'`, replyRule.mediaId, sql`${replyRule.trigger} = 'any_comment'`, replyRule.createdAt, replyRule.id)
  return rows.map(({ coverKey, ...r }) => ({ ...r, hasCover: coverKey !== null }))
}

