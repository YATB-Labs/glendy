// Comment auto-replies, shared by the server and the editor (docs/design/auto-replies.md): the rule's enums and limits,
// its input, and the matcher, so the editor's test field and preview can never disagree with what the server sends.
import { z } from 'zod'
import { siteConfig } from './site'

/** `next_post` waits for the first post published after the rule was made, then becomes a `post` rule for it. */
export const REPLY_TARGETS = ['all_posts', 'post', 'next_post'] as const
export const REPLY_TRIGGERS = ['keywords', 'any_comment'] as const
export const REPLY_RULE_STATUSES = ['active', 'paused'] as const
/** How the private message goes out: `text` with the link, or `button` (Ask first): a message with a button, then the
 *  link in a second message once the person taps it. */
export const REPLY_DM_MODES = ['text', 'button'] as const
export type ReplyDmMode = (typeof REPLY_DM_MODES)[number]

/** One send's state. `calling` is set just before the call that may post; a crash after it ends `uncertain`, never a
 *  second send. `skipped`: the rule has no public reply (a message-only rule), or the creator
 *  deleted it (`deleted`). */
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
  // Waiting, not failed: in line behind Instagram's limit, or refused by it.
  | 'waiting_limit'
  | 'waiting_provider_limit'
  // The send never started, and the recovery sweep gave up restarting it.
  | 'recovery_exhausted'
  // Ask first: Instagram refused the button, so the link went out as text in the one private message instead.
  | 'sent_as_text'
  | 'deleted'
/** What an activity row came to, for its filter. `sent_as_text`: Ask first's link went out as text. */
export const REPLY_OUTCOMES = ['sent', 'waiting', 'failed', 'uncertain', 'sent_as_text'] as const
export type ReplyOutcome = (typeof REPLY_OUTCOMES)[number]
/** Comment text and usernames are kept this long, then pruned. */
export const REPLY_RETENTION_MS = 30 * 24 * 60 * 60 * 1000
/** Instagram allows a private reply only this long after the comment. */
export const PRIVATE_REPLY_WINDOW_MS = 7 * 24 * 60 * 60 * 1000
/** Ask first: the link goes out within this long of the tap, Instagram's messaging window. */
export const POSTBACK_REPLY_WINDOW_MS = 24 * 60 * 60 * 1000

type ReplyTarget = (typeof REPLY_TARGETS)[number]
export type ReplyTrigger = (typeof REPLY_TRIGGERS)[number]

export const MAX_KEYWORD_LENGTH = 50
export const MAX_PUBLIC_REPLY_LENGTH = 300
/** Instagram's private reply limits, the link included. */
export const MAX_MESSAGE_LENGTH = 900
const MAX_MESSAGE_BYTES = 1000
export const MAX_LINK_LENGTH = 2000
/** Ask first: a button message's text and its button's label, Instagram's limits. */
export const MAX_BUTTON_TEXT_LENGTH = 640
export const MAX_BUTTON_LABEL_LENGTH = 20

/** What a rule operation can refuse with. The editor maps each to copy. */
export type ReplyRuleError =
  | 'not_found'
  | 'replies_off'
  // The account already has an Any comment rule for all posts, for this post, or waiting for the next post.
  | 'all_posts_taken'
  | 'post_taken'
  | 'next_post_taken'
  // A rule for the next post reads the account's posts, which needs "View posts".
  | 'view_off'
  // Another rule for the same posts has one of these keywords; the result names it.
  | 'keyword_taken'
  | 'account_taken'
  // Turning the watermark off needs the brand's auto-reply add-on.
  | 'plan_required'

/** An Instagram media id, as a comment webhook names it. */
export const platformId = z.string().regex(/^\d{1,40}$/)

/** A comma between keywords, as each language types it. */
export const KEYWORD_COMMA = /[,，、،]/

/** NFKC, lower case, accents off, so "Café" matches "cafe". Emoji modifiers and keycaps stay, and so do the marks that
 *  make another letter: Hindi vowel signs, Thai tones, the dots of が. */
const normalizeKeyword = (value: string) =>
  value
    .trim()
    .normalize('NFKC')
    .toLowerCase()
    .normalize('NFD')
    .replace(/(?![\uFE0E\uFE0F\u20E3\u3099\u309A])(?=\p{M})\p{Script=Inherited}/gu, '')
    .normalize('NFC')

const emojiEdge = /[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}\u{E0020}-\u{E007F}]|\uFE0F|\u20E3|\u200D/u
const keycapAt = '[\\p{N}#*]\\uFE0F?\\u20E3'
// Written without spaces between words, or with endings joined on: a word boundary there can't be seen.
const joined = '[\\p{scx=Han}\\p{scx=Hiragana}\\p{scx=Katakana}\\p{Script=Hangul}\\p{Script=Thai}\\p{Script=Myanmar}\\p{Script=Khmer}\\p{Script=Lao}]'
const joinedEdge = new RegExp(joined, 'u')
const wordEnd = `[^\\p{L}\\p{N}\\p{M}]|[\\uFE0E\\uFE0F\\u20E3]|${joined}`
const leadingKeycap = new RegExp('^' + keycapAt, 'u')

/**
 * Whether a comment matches: any comment, or one that holds a keyword as whole words, with Unicode word boundaries
 * ("link" matches "Link please!" but not "linked"). A keyword in a script that doesn't show them (リンク in リンクください),
 * or an emoji, matches wherever it appears.
 */
export function matchComment(comment: string, trigger: ReplyTrigger, keywords: readonly string[]): { matched: boolean; keyword?: string } {
  if (trigger === 'any_comment') return { matched: true }
  const text = normalizeKeyword(comment)
  for (const keyword of keywords) {
    const word = normalizeKeyword(keyword)
    if (!word) continue
    const literal = word.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&')
    const chars = [...word]
    const left = emojiEdge.test(chars[0]) || joinedEdge.test(chars[0]) || leadingKeycap.test(word) ? '' : `(?:^|${wordEnd})`
    const right = emojiEdge.test(chars.at(-1)!) || joinedEdge.test(chars.at(-1)!) ? '' : `(?!\\uFE0F?\\u20E3)(?=$|${wordEnd}|${keycapAt})`
    if (new RegExp(left + literal + right, 'u').test(text)) return { matched: true, keyword }
  }
  return { matched: false }
}

/** Whether a rule answers a comment: its trigger matches, and the comment holds none of its excluded words. */
export function matchRule(
  comment: string,
  rule: { trigger: ReplyTrigger; keywords: readonly string[]; excludeKeywords: readonly string[] },
): { matched: boolean; keyword?: string; excluded?: string } {
  const excluded = matchComment(comment, 'keywords', rule.excludeKeywords).keyword
  return excluded ? { matched: false, excluded } : matchComment(comment, rule.trigger, rule.keywords)
}

/**
 * The one rule that answers a comment, of those that match it: a rule for its post before one for all posts, then the
 * longest matching keyword (so "guide" never hides "free guide"), then Any comment. Pass the account's active rules
 * oldest first: that order breaks ties.
 */
export function selectReplyRule<T extends { target: ReplyTarget; mediaId: string | null; trigger: ReplyTrigger; keywords: readonly string[]; excludeKeywords: readonly string[] }>(
  mediaId: string,
  comment: string,
  rules: readonly T[],
): T | undefined {
  // The longest matching keyword's length, 0 for Any comment, -1 for no match.
  const matched = (rule: T) => {
    if (!matchRule(comment, rule).matched) return -1
    return rule.trigger === 'any_comment' ? 0 : Math.max(...rule.keywords.filter((k) => matchComment(comment, 'keywords', [k]).matched).map((k) => k.length))
  }
  return rules
    .filter((rule) => rule.target === 'all_posts' || rule.mediaId === mediaId)
    .map((rule) => ({ rule, post: Number(rule.target === 'post'), length: matched(rule) }))
    .filter((r) => r.length >= 0)
    .sort((a, b) => b.post - a.post || b.length - a.length)[0]?.rule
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

// The watermark (docs/design/auto-replies.md, "Watermark"): always the last line of what glendy sends.
export const WATERMARK_HOST = siteConfig.host
export const SIGN_OFF = `\n\nthis message was sent with ${WATERMARK_HOST}`

/** How long each text a creator writes may be, with room kept for the sign-off when the watermark is on. */
export const replyLimits = (watermark: boolean) => ({
  publicReply: MAX_PUBLIC_REPLY_LENGTH - (watermark ? SIGN_OFF.length : 0),
  message: MAX_MESSAGE_LENGTH - (watermark ? SIGN_OFF.length : 0),
  buttonText: MAX_BUTTON_TEXT_LENGTH - (watermark ? SIGN_OFF.length : 0),
})

/** Whether a private message fits Instagram: 900 characters and 1,000 bytes, the link included. */
const fitsPrivateReply = (text: string) => text.length <= MAX_MESSAGE_LENGTH && new TextEncoder().encode(text).length <= MAX_MESSAGE_BYTES
const fitsButtonText = (text: string) => text.length <= MAX_BUTTON_TEXT_LENGTH

/** The private message, uncut: the text, the link on its own line, then the sign-off. */
const composePrivate = (text: string, link: string | null, watermark: boolean) =>
  text + (link ? `\n${link}` : '') + (watermark ? SIGN_OFF : '')

/**
 * `body + tail` when it fits, else the body cut by whole characters and ended with "…". A rule saved before its
 * watermark came back (a lapsed add-on) can be too long for the sign-off; the link and sign-off are never cut, and if even
 * that can't fit, the message goes out unsigned, as it was validated. The watermark never fails a send.
 */
function fitSigned(body: string, tail: string, unsigned: string, fits: (text: string) => boolean) {
  if (fits(body + tail)) return body + tail
  const chars = Array.from(new Intl.Segmenter().segment(body), (s) => s.segment)
  while (chars.length) {
    chars.pop()
    const cut = chars.join('').trimEnd() + '…' + tail
    if (fits(cut)) return cut
  }
  return unsigned
}

/** The public reply as posted: with the sign-off when the watermark is on. Never cut: Instagram allows 2,200. */
export const publicReplyText = (reply: string, watermark: boolean) => (watermark ? reply + SIGN_OFF : reply)

export function unsignedReply(posted: string) {
  const text = posted.trimEnd()
  return text.endsWith(SIGN_OFF.trim()) ? text.slice(0, -SIGN_OFF.trim().length).trimEnd() : text
}

/** The private message as sent: the link on its own line after the text, then the sign-off when the watermark is on. */
export const privateReplyText = (text: string, link: string | null, watermark: boolean) =>
  fitSigned(text, composePrivate('', link, watermark), composePrivate(text, link, false), fitsPrivateReply)

/** An Ask first message's text as sent, under Instagram's 640: with the sign-off when the watermark is on. */
export const buttonMessageText = (text: string, watermark: boolean) =>
  fitSigned(text, watermark ? SIGN_OFF : '', text, fitsButtonText)

/** `code` and its values are for the editor's words; `message` is the server's English. */
export type ReplyProblem = { message: string } & (
  | { code: 'reply_or_message' | 'message_for_link' | 'link_https' | 'message_bytes' | 'keyword_missing' | 'button_missing' | 'first_message_missing' | 'link_missing' | 'link_message_missing' }
  | { code: 'reply_length' | 'message_and_link_length' | 'link_message_and_link_length' | 'button_length' | 'first_message_length' | 'link_message_length'; limit: number }
  | { code: 'keyword_excluded'; keyword: string }
)
type ReplyContentProblem = ReplyProblem & {
  path: 'keywords' | 'excludeKeywords' | 'publicReplies' | 'dmText' | 'linkUrl' | 'dmButtonLabel' | 'linkDmText' | 'linkButtonLabel'
}

/** What's wrong with a rule's content, field by field, or nothing. The editor and the zod schema share it. `watermark`:
 *  whether sends will carry the sign-off, which takes room from each text. */
export function replyContentProblems(value: {
  trigger: ReplyTrigger
  keywords: readonly string[]
  excludeKeywords: readonly string[]
  publicReplies: readonly string[]
  dmText: string | null
  linkUrl: string | null
  dmMode?: ReplyDmMode
  dmButtonLabel?: string | null
  linkDmText?: string | null
  linkButtonLabel?: string | null
  watermark: boolean
}): ReplyContentProblem[] {
  const problems: ReplyContentProblem[] = []
  const limit = replyLimits(value.watermark).publicReply
  const publicReplies: ReplyContentProblem[] = value.publicReplies.some((r) => r.length > limit)
    ? [{ path: 'publicReplies', code: 'reply_length', limit, message: `Keep each reply to ${limit} characters.` }]
    : []
  if (value.dmMode === 'button') return problems.concat(keywordProblems(value), publicReplies, askFirstProblems(value))
  problems.push(...keywordProblems(value), ...publicReplies)
  if (value.publicReplies.length === 0 && !value.dmText) problems.push({ path: 'publicReplies', code: 'reply_or_message', message: 'Add a reply or a private message.' })
  if (value.linkUrl && !value.dmText) problems.push({ path: 'dmText', code: 'message_for_link', message: 'Add a message to send with the link.' })
  if (value.linkUrl && !validReplyLink(value.linkUrl)) problems.push({ path: 'linkUrl', code: 'link_https', message: 'Use an https:// link.' })
  const sent = value.dmText ? composePrivate(value.dmText, value.linkUrl, value.watermark) : ''
  if (value.dmText && !fitsPrivateReply(sent)) problems.push({ path: 'dmText', ...tooLong(sent, 'message_and_link_length', value.watermark) })
  return problems
}

/** Why a private message doesn't fit: too many characters, or too many bytes for that many. */
const tooLong = (sent: string, code: 'message_and_link_length' | 'link_message_and_link_length', watermark: boolean): ReplyProblem => {
  if (sent.length <= MAX_MESSAGE_LENGTH) return { code: 'message_bytes', message: 'Shorten the message: emoji and accented letters take more room, and Instagram counts bytes too.' }
  const limit = replyLimits(watermark).message
  const what = code === 'message_and_link_length' ? 'the message and its link' : 'the link message and its link'
  return { code, limit, message: `Keep ${what} to ${limit} characters.` }
}

function keywordProblems(value: { trigger: ReplyTrigger; keywords: readonly string[]; excludeKeywords: readonly string[] }): ReplyContentProblem[] {
  const keywords = savedKeywords(value.trigger, value.keywords)
  if (value.trigger === 'keywords' && keywords.length === 0) return [{ path: 'keywords', code: 'keyword_missing', message: 'Add a keyword, or choose Any comment.' }]
  // Such a keyword could never match.
  const never = keywords.find((k) => matchComment(k, 'keywords', value.excludeKeywords).matched)
  return never ? [{ path: 'excludeKeywords', code: 'keyword_excluded', keyword: never, message: `Your excluded words rule out the keyword “${never}”. Change one of them.` }] : []
}

/** Ask first needs the whole conversation: the first message and its button, then the link message, its link and button.
 *  The link message, with the link, must also fit one private message: it goes out that way if Instagram refuses the
 *  button. */
function askFirstProblems(value: Parameters<typeof replyContentProblems>[0]): ReplyContentProblem[] {
  const problems: ReplyContentProblem[] = []
  const max = replyLimits(value.watermark).buttonText
  const label = (path: 'dmButtonLabel' | 'linkButtonLabel', text: string | null | undefined) => {
    if (!text) problems.push({ path, code: 'button_missing', message: 'Add the button’s label.' })
    else if (text.length > MAX_BUTTON_LABEL_LENGTH)
      problems.push({ path, code: 'button_length', limit: MAX_BUTTON_LABEL_LENGTH, message: `Keep the button to ${MAX_BUTTON_LABEL_LENGTH} characters.` })
  }
  if (!value.dmText) problems.push({ path: 'dmText', code: 'first_message_missing', message: 'Add the first message.' })
  else if (value.dmText.length > max) problems.push({ path: 'dmText', code: 'first_message_length', limit: max, message: `Keep the first message to ${max} characters.` })
  label('dmButtonLabel', value.dmButtonLabel)
  if (!value.linkUrl) problems.push({ path: 'linkUrl', code: 'link_missing', message: 'Add the link to send after the tap.' })
  else if (!validReplyLink(value.linkUrl)) problems.push({ path: 'linkUrl', code: 'link_https', message: 'Use an https:// link.' })
  if (!value.linkDmText) problems.push({ path: 'linkDmText', code: 'link_message_missing', message: 'Add the message that comes with the link.' })
  else if (value.linkDmText.length > max) {
    problems.push({ path: 'linkDmText', code: 'link_message_length', limit: max, message: `Keep the link message to ${max} characters.` })
  } else if (value.linkUrl) {
    const fallback = composePrivate(value.linkDmText, value.linkUrl, value.watermark)
    if (!fitsPrivateReply(fallback)) problems.push({ path: 'linkDmText', ...tooLong(fallback, 'link_message_and_link_length', value.watermark) })
  }
  label('linkButtonLabel', value.linkButtonLabel)
  return problems
}

/** One keyword or phrase. The editor separates them with commas, so none is saved with one (a full-width one becomes one). */
const keywordInput = z.string().trim().min(1).max(MAX_KEYWORD_LENGTH).refine((k) => !KEYWORD_COMMA.test(k), 'One keyword or phrase each, without commas.')

/** What a rule says and when: everything but its account and post, which don't change once saved. A rule needs a public
 *  reply, a private message, or both. */
export const replyRuleContent = z
  .object({
    trigger: z.enum(REPLY_TRIGGERS),
    keywords: z.array(keywordInput),
    /** A comment holding one of these gets nothing from this rule. */
    excludeKeywords: z.array(keywordInput).default([]),
    publicReplies: z.array(z.string().trim().min(1).max(MAX_PUBLIC_REPLY_LENGTH)),
    dmText: z.string().trim().min(1).max(MAX_MESSAGE_LENGTH).nullable().default(null),
    linkUrl: z.string().trim().min(1).max(MAX_LINK_LENGTH).nullable().default(null),
    dmMode: z.enum(REPLY_DM_MODES).default('text'),
    dmButtonLabel: z.string().trim().min(1).max(MAX_BUTTON_LABEL_LENGTH).nullable().default(null),
    linkDmText: z.string().trim().min(1).max(MAX_MESSAGE_LENGTH).nullable().default(null),
    linkButtonLabel: z.string().trim().min(1).max(MAX_BUTTON_LABEL_LENGTH).nullable().default(null),
    /** Sign what glendy sends. Turning it off needs the brand's auto-reply add-on, checked by the operations and again at send time. */
    watermark: z.boolean().default(true),
  })
  .superRefine((value, ctx) => {
    for (const p of replyContentProblems(value)) ctx.addIssue({ code: 'custom', path: [p.path], message: p.message })
  })
export type ReplyRuleContent = z.infer<typeof replyRuleContent>
