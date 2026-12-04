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
 *  second send. `skipped`: the rule has no public reply (a message-only rule). */
export const REPLY_SEND_STATES = ['none', 'calling', 'sent', 'failed', 'uncertain', 'skipped'] as const
export type ReplySendState = (typeof REPLY_SEND_STATES)[number]
/** Why a send didn't go out, for the activity list. Free text, not a lookup table, like other error codes. */
export type ReplyFailure =
  | 'access_ended'
  | 'reconnect'
  | 'rate_limited'
  | 'failed'
  | 'uncertain'
  // Private messages: Instagram's 7-day window passed, another app already answered the comment in private, or the
  // account doesn't allow access to messages.
  | 'window_closed'
  | 'already_replied'
  | 'messages_closed'
  // Waiting, not failed: glendy's own hourly cap, or Instagram's rate limit. wait_until says when it goes out.
  | 'waiting_limit'
  | 'waiting_provider_limit'
  // The send never started, and the recovery sweep gave up restarting it.
  | 'recovery_exhausted'
/** Comment text and usernames are kept this long, then pruned. */
export const REPLY_RETENTION_MS = 30 * 24 * 60 * 60 * 1000
/** Instagram allows a private reply only this long after the comment. */
export const PRIVATE_REPLY_WINDOW_MS = 7 * 24 * 60 * 60 * 1000
/** Sends per Instagram account per hour, under Meta's 750 private replies an hour. */
export const REPLY_HOURLY_LIMITS = { public: 300, private: 150 } as const

export type ReplyTarget = (typeof REPLY_TARGETS)[number]
export type ReplyTrigger = (typeof REPLY_TRIGGERS)[number]
export type ReplyRuleStatus = (typeof REPLY_RULE_STATUSES)[number]

export const MAX_KEYWORDS = 20
export const MAX_KEYWORD_LENGTH = 50
export const MAX_PUBLIC_REPLIES = 3
export const MAX_PUBLIC_REPLY_LENGTH = 300
/** Instagram's private reply limits, the link included. */
export const MAX_MESSAGE_LENGTH = 900
const MAX_MESSAGE_BYTES = 1000
export const MAX_LINK_LENGTH = 2000
/** Per Instagram account: one all-posts rule and up to this many single-post rules. */
export const MAX_POST_RULES = 50

/** What a rule operation can refuse with. The editor maps each to copy. */
export const REPLY_RULE_ERRORS = ['not_found', 'replies_off', 'all_posts_taken', 'post_taken', 'too_many_post_rules', 'account_taken'] as const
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

/** An https link, without credentials or spaces. */
export function validReplyLink(value: string) {
  if (!/^https:\/\//i.test(value) || /[\s\p{Cc}]/u.test(value)) return false
  try {
    const url = new URL(value)
    return !url.username && !url.password
  } catch {
    return false
  }
}

/** The private message as sent: the link on its own line after the text. */
export const privateReplyText = (text: string, link: string | null) => (link ? `${text}\n${link}` : text)

/** Whether a private message fits Instagram: 900 characters and 1,000 bytes, the link included. */
export const fitsPrivateReply = (text: string) => text.length <= MAX_MESSAGE_LENGTH && new TextEncoder().encode(text).length <= MAX_MESSAGE_BYTES

/** What's wrong with a rule's content, field by field, or nothing. The editor and the zod schema share it. */
export function replyContentProblems(value: {
  trigger: ReplyTrigger
  keywords: readonly string[]
  publicReplies: readonly string[]
  dmText: string | null
  linkUrl: string | null
}): { path: 'keywords' | 'publicReplies' | 'dmText' | 'linkUrl'; message: string }[] {
  const problems: ReturnType<typeof replyContentProblems> = []
  if (value.trigger === 'keywords' && savedKeywords('keywords', value.keywords).length === 0) {
    problems.push({ path: 'keywords', message: 'Add a keyword, or choose Any comment.' })
  }
  if (value.publicReplies.length === 0 && !value.dmText) problems.push({ path: 'publicReplies', message: 'Add a reply or a private message.' })
  if (value.linkUrl && !value.dmText) problems.push({ path: 'dmText', message: 'Add a message to send with the link.' })
  if (value.linkUrl && !validReplyLink(value.linkUrl)) problems.push({ path: 'linkUrl', message: 'Use an https:// link.' })
  const sent = value.dmText ? privateReplyText(value.dmText, value.linkUrl) : ''
  if (value.dmText && !fitsPrivateReply(sent)) {
    problems.push({
      path: 'dmText',
      message:
        sent.length > MAX_MESSAGE_LENGTH
          ? `Keep the message and its link to ${MAX_MESSAGE_LENGTH} characters.`
          : 'Shorten the message: emoji and accented letters take more room, and Instagram counts bytes too.',
    })
  }
  return problems
}

/** What a rule says and when: everything but its account and post, which don't change once saved. A rule needs a public
 *  reply, a private message, or both. */
export const replyRuleContent = z
  .object({
    trigger: z.enum(REPLY_TRIGGERS),
    keywords: z.array(z.string().trim().min(1).max(MAX_KEYWORD_LENGTH)).max(MAX_KEYWORDS),
    publicReplies: z.array(z.string().trim().min(1).max(MAX_PUBLIC_REPLY_LENGTH)).max(MAX_PUBLIC_REPLIES),
    dmText: z.string().trim().min(1).max(MAX_MESSAGE_LENGTH).nullable().default(null),
    linkUrl: z.string().trim().min(1).max(MAX_LINK_LENGTH).nullable().default(null),
  })
  .superRefine((value, ctx) => {
    for (const p of replyContentProblems(value)) ctx.addIssue({ code: 'custom', path: [p.path], message: p.message })
  })
export type ReplyRuleContent = z.infer<typeof replyRuleContent>

/** Starting replies in the editor: three, because identical replies under every comment look like spam. */
export const DEFAULT_PUBLIC_REPLIES = ['Thank you! 💙', 'So glad you’re here!', 'Appreciate you ✨']
