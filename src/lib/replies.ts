// Comment auto-replies, shared by the server and the editor (docs/design/auto-replies.md): the rule's enums and limits,
// its input, and the matcher, so the editor's test field and preview can never disagree with what the server sends.
// Ported from socialqueue's src/lib/replies.ts.
import { z } from 'zod'

export const REPLY_TARGETS = ['all_posts', 'post'] as const
export const REPLY_TRIGGERS = ['keywords', 'any_comment'] as const
export const REPLY_RULE_STATUSES = ['active', 'paused'] as const
/** How the private message goes out. `button` (Ask first) arrives with its phase. */
export const REPLY_DM_MODES = ['text'] as const

/** One send's state. `calling` is set just before the call that may post; a crash after it ends `uncertain`, never a
 *  second send. */
export const REPLY_SEND_STATES = ['none', 'calling', 'sent', 'failed', 'uncertain'] as const
export type ReplySendState = (typeof REPLY_SEND_STATES)[number]
/** Why a send didn't go out, for the activity list. Free text, not a lookup table, like other error codes. */
export type ReplyFailure = 'access_ended' | 'reconnect' | 'rate_limited' | 'failed' | 'uncertain'
/** Comment text and usernames are kept this long, then pruned. */
export const REPLY_RETENTION_MS = 30 * 24 * 60 * 60 * 1000

export type ReplyTarget = (typeof REPLY_TARGETS)[number]
export type ReplyTrigger = (typeof REPLY_TRIGGERS)[number]
export type ReplyRuleStatus = (typeof REPLY_RULE_STATUSES)[number]

export const MAX_KEYWORDS = 20
export const MAX_KEYWORD_LENGTH = 50
export const MAX_PUBLIC_REPLIES = 3
export const MAX_PUBLIC_REPLY_LENGTH = 300
/** Per Instagram account: one all-posts rule and up to this many single-post rules. */
export const MAX_POST_RULES = 50

/** What a rule operation can refuse with. The editor maps each to copy. */
export const REPLY_RULE_ERRORS = ['not_found', 'replies_off', 'all_posts_taken', 'post_taken', 'too_many_post_rules'] as const
export type ReplyRuleError = (typeof REPLY_RULE_ERRORS)[number]

/** An Instagram media id, as a comment webhook names it. */
export const platformId = z.string().regex(/^\d{1,40}$/)

/** NFKC, lower case, accents off, so "Café" matches "cafe". Emoji modifiers and keycaps stay. */
export const normalizeKeyword = (value: string) =>
  value
    .trim()
    .normalize('NFKC')
    .toLowerCase()
    .normalize('NFD')
    .replace(/(?![\uFE0E\uFE0F\u20E3])\p{M}/gu, '')

const emojiEdge = /[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}\u{E0020}-\u{E007F}]|\uFE0F|\u20E3|\u200D/u
const keycapAt = '[\\p{N}#*]\\uFE0F?\\u20E3'
const leadingKeycap = new RegExp('^' + keycapAt, 'u')

/**
 * Whether a comment matches: any comment, or one that holds a keyword as whole words, with Unicode word boundaries
 * ("link" matches "Link please!" but not "linked"). An emoji keyword matches wherever its sequence appears.
 */
export function matchComment(comment: string, trigger: ReplyTrigger, keywords: readonly string[]): { matched: boolean; keyword?: string } {
  if (trigger === 'any_comment') return { matched: true }
  const text = normalizeKeyword(comment)
  for (const keyword of keywords) {
    const word = normalizeKeyword(keyword)
    if (!word) continue
    const literal = word.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&')
    const chars = [...word]
    const left = emojiEdge.test(chars[0]) || leadingKeycap.test(word) ? '' : '(?:^|[^\\p{L}\\p{N}])'
    const right = emojiEdge.test(chars.at(-1)!) ? '' : '(?!\\uFE0F?\\u20E3)(?=$|[^\\p{L}\\p{N}]|' + keycapAt + ')'
    if (new RegExp(left + literal + right, 'u').test(text)) return { matched: true, keyword }
  }
  return { matched: false }
}

/** The rule that answers a comment: an active rule for its post first, then the all-posts rule. */
export function selectReplyRule<T extends { target: ReplyTarget; mediaId: string | null; trigger: ReplyTrigger; keywords: readonly string[] }>(
  mediaId: string,
  comment: string,
  rules: readonly T[],
): T | undefined {
  const matches = (rule: T) => matchComment(comment, rule.trigger, rule.keywords).matched
  return (
    rules.find((rule) => rule.target === 'post' && rule.mediaId === mediaId && matches(rule)) ??
    rules.find((rule) => rule.target === 'all_posts' && matches(rule))
  )
}

/** Keywords as saved: normalized, deduplicated, none for "any comment". */
export const savedKeywords = (trigger: ReplyTrigger, keywords: readonly string[]) =>
  trigger === 'keywords' ? [...new Set(keywords.map(normalizeKeyword).filter(Boolean))] : []

/** What a rule says and when: everything but its account and post, which don't change once saved. */
export const replyRuleContent = z
  .object({
    trigger: z.enum(REPLY_TRIGGERS),
    keywords: z.array(z.string().trim().min(1).max(MAX_KEYWORD_LENGTH)).max(MAX_KEYWORDS),
    publicReplies: z.array(z.string().trim().min(1).max(MAX_PUBLIC_REPLY_LENGTH)).min(1).max(MAX_PUBLIC_REPLIES),
  })
  .superRefine((value, ctx) => {
    if (value.trigger === 'keywords' && savedKeywords('keywords', value.keywords).length === 0) {
      ctx.addIssue({ code: 'custom', path: ['keywords'], message: 'Add a keyword, or choose Any comment.' })
    }
  })
export type ReplyRuleContent = z.infer<typeof replyRuleContent>

/** Starting replies in the editor: three, because identical replies under every comment look like spam. */
export const DEFAULT_PUBLIC_REPLIES = ['Thank you! 💙', 'So glad you’re here!', 'Appreciate you ✨']
