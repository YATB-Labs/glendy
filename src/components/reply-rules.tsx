// Reply rules on /replies and their editor (docs/design/auto-replies.md, "Rules").
import { Link, useNavigate, useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useId, useState, type ReactNode } from 'react'
import {
  buttonMessageText,
  matchRule,
  MAX_BUTTON_LABEL_LENGTH,
  MAX_KEYWORD_LENGTH,
  MAX_LINK_LENGTH,
  privateReplyText,
  publicReplyText,
  replyContentProblems,
  replyLimits,
  WATERMARK_HOST,
  type ReplyDmMode,
  type ReplyRuleError,
  type ReplyTrigger,
} from '#/lib/replies'
import { siteConfig } from '#/lib/site'
import type { RepliesOverview } from '#/server/replies/overview'
import { createRule, deleteRule, getReplyPosts, setRuleStatus, updateRule } from '#/server/replies/functions'
import { GlendyMark } from './glendy-mark'
import { Button, buttonClass, CARD, CHECKBOX, Field, FormError, INPUT, Picker, TEXTAREA } from './ui'

type Account = RepliesOverview['accounts'][number]
type Rule = Account['rules'][number]

const RULE_ERROR: Record<ReplyRuleError, string> = {
  not_found: "That rule or post isn't here any more. Reload and try again.",
  replies_off: `${siteConfig.name} can't answer comments on this account right now. Check its state on Auto replies.`,
  all_posts_taken: 'This account already has an Any comment rule for all posts. Edit that one.',
  post_taken: 'This post already has an Any comment rule. Edit that one.',
  next_post_taken: 'An Any comment rule is already waiting for the next post. Edit that one.',
  view_off: 'The next post needs “View posts” on this account. Turn it on in Accounts, then save.',
  keyword_taken: 'Another rule for the same posts already uses one of these keywords. Remove it from one of them.',
  account_taken: `Another ${siteConfig.name} brand already answers this account's comments. Pause its rules there first.`,
  plan_required: `Turning off “sent with ${WATERMARK_HOST}” needs a paid plan for this brand. Turn it back on to save.`,
}

const ruleError = ({ error, keyword }: { error: ReplyRuleError; keyword?: string }) =>
  keyword ? `Another rule for the same posts already uses “${keyword}”. Remove it from one of them.` : RULE_ERROR[error]

const keywordList = (text: string) =>
  text
    .split(',')
    .map((k) => k.trim())
    .filter(Boolean)

const quoted = (words: string[]) => words.map((k) => `“${k}”`).join(', ')

function triggerText(rule: Pick<Rule, 'trigger' | 'keywords' | 'excludeKeywords'>) {
  const text = rule.trigger === 'any_comment' ? 'Any comment' : quoted(rule.keywords)
  return rule.excludeKeywords.length ? `${text}, except ${quoted(rule.excludeKeywords)}` : text
}

/** The posts a rule answers on, as the rules list and the editor name them. */
const targetText = (target: Rule['target'], caption?: string | null) =>
  target === 'all_posts' ? 'All posts' : target === 'next_post' ? 'Next post' : caption || 'One post'

function PostThumb({ postId, hasCover }: { postId: string | null; hasCover: boolean }) {
  return postId && hasCover ? (
    <img src={`/api/posts/${postId}/cover`} alt="" loading="lazy" className="size-10 shrink-0 rounded-xl bg-zinc-100 object-cover" />
  ) : (
    <span className="size-10 shrink-0 rounded-xl bg-zinc-100" />
  )
}

/** One rule on /replies: what it answers, its switch, and Edit and Delete. */
function RuleRow({ rule }: { rule: Rule }) {
  const router = useRouter()
  const setStatus = useServerFn(setRuleStatus)
  const remove = useServerFn(deleteRule)
  const [confirming, setConfirming] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const label = targetText(rule.target, rule.caption)

  async function run(action: () => Promise<{ ok: true } | { ok: false; error: ReplyRuleError; keyword?: string }>) {
    setPending(true)
    setError(null)
    try {
      const result = await action()
      if (!result.ok) setError(ruleError(result))
      await router.invalidate()
    } catch {
      setError("That didn't go through. Try again.")
    } finally {
      setPending(false)
    }
  }

  return (
    <li aria-label={`Rule: ${label}, ${triggerText(rule)}`} className="space-y-2 py-3">
      <div className="flex flex-wrap items-center gap-3">
        {rule.target === 'post' && <PostThumb postId={rule.postId} hasCover={rule.hasCover} />}
        <div className="min-w-[70%] flex-1 sm:min-w-0">
          <p className="truncate text-sm font-medium">{label}</p>
          <p className="text-sm wrap-anywhere text-zinc-600 sm:truncate">
            {triggerText(rule)}
            {rule.dmText && (rule.dmMode === 'button' ? ' · asks first, then sends a link' : ' · sends a message')}
          </p>
        </div>
        <span
          className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${rule.status === 'active' ? 'bg-emerald-50 text-emerald-800' : 'bg-zinc-100 text-zinc-700'}`}
        >
          {rule.status === 'active' ? 'On' : 'Paused'}
        </span>
        <Link to="/replies/$ruleId" params={{ ruleId: rule.id }} className={buttonClass('secondary', 'sm')}>
          Edit
        </Link>
        <Button
          variant="secondary"
          size="sm"
          className="w-auto!"
          disabled={pending}
          onClick={() => run(() => setStatus({ data: { ruleId: rule.id, status: rule.status === 'active' ? 'paused' : 'active' } }))}
        >
          {rule.status === 'active' ? 'Pause' : 'Resume'}
        </Button>
        {!confirming && (
          <button type="button" onClick={() => setConfirming(true)} className="text-[13px] text-zinc-600 underline hover:text-zinc-900">
            Delete
          </button>
        )}
      </div>
      {confirming && (
        <div className="flex flex-wrap items-center justify-end gap-2 rounded-2xl border border-zinc-200 p-3 text-sm">
          <span className="mr-auto text-zinc-700">Delete this rule? Its activity goes with it.</span>
          <Button variant="secondary" size="sm" className="w-auto!" onClick={() => setConfirming(false)} disabled={pending}>
            Keep it
          </Button>
          <Button variant="danger" size="sm" className="w-auto!" disabled={pending} onClick={() => run(() => remove({ data: { ruleId: rule.id } }))}>
            Delete rule
          </Button>
        </div>
      )}
      <FormError message={error} />
    </li>
  )
}

/** An account's rules, or the nudge to make the first one. `mascot`: this account's nudge is the page's one moment. */
export function AccountRules({ account, mascot }: { account: Account; mascot: boolean }) {
  const canAdd = account.replies === 'on' || account.replies === 'pending'
  if (account.rules.length === 0) {
    if (!canAdd) return null
    return (
      <div className="mt-3 rounded-3xl border-2 border-dashed border-zinc-200 px-6 py-8 text-center">
        {mascot && <GlendyMark size={56} mood="happy" className="mx-auto mb-3" />}
        <h3 className="font-semibold tracking-tight">Nobody’s said the magic word yet</h3>
        <p className="mx-auto mt-1 max-w-sm text-sm text-zinc-600">A rule answers comments that contain a keyword, with a reply under the comment.</p>
        <Link to="/replies/new" search={{ connection: account.connectionId }} className={`mt-4 ${buttonClass()}`}>
          New rule
        </Link>
      </div>
    )
  }
  return (
    <div className="mt-3">
      <ul aria-label={`Rules for ${account.handle ? `@${account.handle}` : 'this account'}`} className="divide-y divide-zinc-100">
        {account.rules.map((rule) => (
          <RuleRow key={rule.id} rule={rule} />
        ))}
      </ul>
      {canAdd && (
        <Link to="/replies/new" search={{ connection: account.connectionId }} className={`mt-2 ${buttonClass('secondary', 'sm')}`}>
          New rule
        </Link>
      )}
    </div>
  )
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <fieldset className="space-y-3">
      <legend className="text-sm font-medium text-zinc-900">{title}</legend>
      {hint && <p className="-mt-2 text-sm text-zinc-500">{hint}</p>}
      {children}
    </fieldset>
  )
}

/** A message as Instagram shows it, with its button when it has one. */
function MessageBubble({ text, button }: { text: string; button?: string | null }) {
  return (
    <div className="overflow-hidden rounded-2xl bg-zinc-900 text-sm text-white">
      <p className="p-3 wrap-anywhere whitespace-pre-line">{text}</p>
      {button !== undefined && <p className="border-t border-white/15 px-3 py-2 text-center font-medium">{button || 'Button'}</p>}
    </div>
  )
}

function Choice({ name, checked, onChange, children }: { name: string; checked: boolean; onChange: () => void; children: ReactNode }) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <input type="radio" name={name} checked={checked} onChange={onChange} className="size-4 accent-brand-600" />
      {children}
    </label>
  )
}

type EditorPost = { postId: string; mediaId: string; caption: string | null; hasCover: boolean }

/** The post grid: the account's imported posts, more on request. */
function PostPicker({
  brandId,
  connectionId,
  picked,
  onPick,
}: {
  brandId: string
  connectionId: string
  picked: string | null
  onPick: (mediaId: string) => void
}) {
  const load = useServerFn(getReplyPosts)
  const [posts, setPosts] = useState<EditorPost[] | null>(null)
  const [next, setNext] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function more(cursor?: string) {
    setLoading(true)
    setError(null)
    try {
      const page = await load({ data: { brandId, connectionId, cursor } })
      if (!page.ok) return setError(RULE_ERROR[page.error])
      setPosts((now) => [...(cursor ? (now ?? []) : []), ...page.posts])
      setNext(page.next)
    } catch {
      setError("Couldn't load your posts. Try again.")
    } finally {
      setLoading(false)
    }
  }

  if (posts === null) {
    return (
      <div className="space-y-2">
        {picked && <p className="text-sm text-zinc-700">A post is chosen.</p>}
        <Button type="button" variant="secondary" size="sm" className="w-auto!" onClick={() => more()} disabled={loading}>
          {loading ? 'Finding your posts…' : picked ? 'Choose another post' : 'Choose post'}
        </Button>
        <FormError message={error} />
      </div>
    )
  }
  if (posts.length === 0) {
    return <p className="text-sm text-zinc-600">No posts to pick here. Posts show up once “View posts” is on for this account.</p>
  }
  return (
    <div className="space-y-3">
      <ul aria-label="Posts" className="grid grid-cols-3 gap-2 sm:grid-cols-4">
        {posts.map((p) => (
          <li key={p.mediaId}>
            <button
              type="button"
              aria-pressed={picked === p.mediaId}
              aria-label={p.caption || 'Untitled post'}
              onClick={() => onPick(p.mediaId)}
              className={`block w-full overflow-hidden rounded-2xl border-2 text-left transition-colors ${picked === p.mediaId ? 'border-brand-600' : 'border-transparent hover:border-zinc-200'}`}
            >
              {p.hasCover ? (
                <img src={`/api/posts/${p.postId}/cover`} alt="" loading="lazy" className="aspect-[4/5] w-full bg-zinc-100 object-cover" />
              ) : (
                <span className="block aspect-[4/5] w-full bg-zinc-100" />
              )}
              <span className="block truncate px-1.5 py-1 text-xs text-zinc-600">{p.caption || 'Untitled post'}</span>
            </button>
          </li>
        ))}
      </ul>
      {next && (
        <Button type="button" variant="secondary" size="sm" className="w-auto!" onClick={() => more(next)} disabled={loading}>
          {loading ? 'Loading…' : 'More posts'}
        </Button>
      )}
      <FormError message={error} />
    </div>
  )
}

type RuleEditorProps = {
  brandId: string
  /** Whether the brand may send without the watermark: a paid plan, or billing off. */
  canRemoveWatermark: boolean
  /** The accounts a new rule can be for: each one that can answer comments. */
  accounts: { connectionId: string; handle: string | null }[]
  initial: {
    id?: string
    connectionId: string
    target: Rule['target']
    mediaId: string | null
    caption?: string | null
    trigger: ReplyTrigger
    keywords: string[]
    excludeKeywords: string[]
    publicReplies: string[]
    dmText: string | null
    linkUrl: string | null
    dmMode?: ReplyDmMode
    dmButtonLabel?: string | null
    linkDmText?: string | null
    linkButtonLabel?: string | null
    watermark?: boolean
  }
}

/** Create or edit a rule, with a live preview. The account and post are fixed once saved. */
export function RuleEditor({ brandId, canRemoveWatermark, accounts, initial }: RuleEditorProps) {
  const navigate = useNavigate()
  const create = useServerFn(createRule)
  const update = useServerFn(updateRule)
  const editing = Boolean(initial.id)
  const [connectionId, setConnectionId] = useState(initial.connectionId)
  const [target, setTarget] = useState(initial.target)
  const [mediaId, setMediaId] = useState(initial.mediaId)
  const [trigger, setTrigger] = useState(initial.trigger)
  const [keywordText, setKeywordText] = useState(initial.keywords.join(', '))
  const [excludeText, setExcludeText] = useState(initial.excludeKeywords.join(', '))
  const [replies, setReplies] = useState(initial.publicReplies)
  const ids = useId()
  const [dmText, setDmText] = useState(initial.dmText ?? '')
  const [linkUrl, setLinkUrl] = useState(initial.linkUrl ?? '')
  const [dmMode, setDmMode] = useState<ReplyDmMode>(initial.dmMode ?? 'text')
  const [dmButtonLabel, setDmButtonLabel] = useState(initial.dmButtonLabel ?? 'Send me the link')
  const [linkDmText, setLinkDmText] = useState(initial.linkDmText ?? 'Here you go!')
  const [linkButtonLabel, setLinkButtonLabel] = useState(initial.linkButtonLabel ?? 'Open link')
  const askFirst = dmMode === 'button'
  const [watermarkChoice, setWatermarkChoice] = useState(initial.watermark ?? true)
  // Without a paid plan every send is signed, so the form saves, checks and previews it that way.
  const watermark = watermarkChoice || !canRemoveWatermark
  const limits = replyLimits(watermark)
  const [sample, setSample] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // What would be saved: no keywords for Any comment, whatever the hidden field still holds. The same checks as
  // replyRuleContent, so the server never refuses what the form let through.
  const keywords = trigger === 'keywords' ? keywordList(keywordText) : []
  const excludeKeywords = keywordList(excludeText)
  const accountHandle = accounts.find((a) => a.connectionId === connectionId)?.handle
  const handle = accountHandle ?? 'you'
  const test = sample.trim() ? matchRule(sample, { trigger, keywords, excludeKeywords }) : null
  const rule = {
    trigger,
    keywords,
    excludeKeywords,
    publicReplies: replies.map((r) => r.trim()).filter(Boolean),
    dmText: dmText.trim() || null,
    linkUrl: ((askFirst || dmText.trim()) && linkUrl.trim()) || null,
    dmMode,
    dmButtonLabel: askFirst ? dmButtonLabel.trim() || null : null,
    linkDmText: askFirst ? linkDmText.trim() || null : null,
    linkButtonLabel: askFirst ? linkButtonLabel.trim() || null : null,
    watermark,
  }
  const missing =
    [...keywords, ...excludeKeywords].some((k) => k.length > MAX_KEYWORD_LENGTH)
      ? `Keep each keyword to ${MAX_KEYWORD_LENGTH} characters.`
      : (replyContentProblems({ ...rule, linkUrl: linkUrl.trim() || null })[0]?.message ??
        (target === 'post' && !mediaId ? 'Choose the post.' : null))

  async function save() {
    if (missing) return setError(missing)
    setPending(true)
    setError(null)
    try {
      const result = initial.id
        ? await update({ data: { ruleId: initial.id, rule } })
        : await create({
            data: {
              brandId,
              connectionId,
              rule: target === 'post' ? { ...rule, target, mediaId: mediaId! } : { ...rule, target },
            },
          })
      if (!result.ok) {
        setError(ruleError(result))
        setPending(false)
        return
      }
      await navigate({ to: '/replies' })
    } catch {
      setError("That didn't save. Check your connection and try again.")
      setPending(false)
    }
  }

  return (
    <main className="mx-auto max-w-5xl px-4 pt-10 pb-20">
      <Link to="/replies" className="text-sm text-zinc-600 hover:text-zinc-900">
        ← Auto replies
      </Link>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">{editing ? 'Edit rule' : 'New rule'}</h1>
      <div className="mt-8 grid gap-8 md:grid-cols-[1fr_20rem]">
        <form
          noValidate
          className="space-y-8"
          onSubmit={(e) => {
            e.preventDefault()
            void save()
          }}
        >
          <Section title="Account">
            {editing || accounts.length < 2 ? (
              <p className="text-sm text-zinc-700">{accountHandle ? `@${accountHandle}` : 'Instagram account'}</p>
            ) : (
              <Picker
                label="Account"
                hideLabel
                value={connectionId}
                options={accounts.map((a) => ({ value: a.connectionId, label: a.handle ? `@${a.handle}` : 'Instagram account' }))}
                onChange={(value) => {
                  setConnectionId(value)
                  setMediaId(null)
                }}
              />
            )}
          </Section>

          <Section title="Posts" hint="A rule for one post answers first, then the longest matching keyword, then Any comment.">
            {editing ? (
              <p className="text-sm text-zinc-700">{targetText(target, initial.caption)}</p>
            ) : (
              <>
                <div className="flex flex-wrap gap-4">
                  <Choice name="target" checked={target === 'all_posts'} onChange={() => setTarget('all_posts')}>
                    All posts
                  </Choice>
                  <Choice name="target" checked={target === 'post'} onChange={() => setTarget('post')}>
                    One post
                  </Choice>
                  <Choice name="target" checked={target === 'next_post'} onChange={() => setTarget('next_post')}>
                    Next post
                  </Choice>
                </div>
                {target === 'post' && <PostPicker key={connectionId} brandId={brandId} connectionId={connectionId} picked={mediaId} onPick={setMediaId} />}
              </>
            )}
          </Section>

          <Section title="When a comment">
            <div className="flex flex-wrap gap-4">
              <Choice name="trigger" checked={trigger === 'keywords'} onChange={() => setTrigger('keywords')}>
                has a keyword
              </Choice>
              <Choice name="trigger" checked={trigger === 'any_comment'} onChange={() => setTrigger('any_comment')}>
                is any comment
              </Choice>
            </div>
            {trigger === 'keywords' && (
              <div className="text-sm">
                <label className="block">
                  <span className="mb-1.5 block font-medium text-zinc-700">Keywords</span>
                  <input
                    className={INPUT}
                    value={keywordText}
                    onChange={(e) => setKeywordText(e.target.value)}
                    placeholder="link, recipe"
                    aria-describedby={`${ids}-keywords`}
                  />
                </label>
                <span id={`${ids}-keywords`} className="mt-1.5 block text-zinc-500">
                  Separate them with commas. Whole words or phrases; case and accents don’t matter.
                </span>
              </div>
            )}
            <Field label="Exclude words (optional)" value={excludeText} onChange={(e) => setExcludeText(e.target.value)} placeholder="price, refund" />
            <div className="text-sm">
              <label className="block">
                <span className="mb-1.5 block font-medium text-zinc-700">Try a comment</span>
                <input className={INPUT} value={sample} onChange={(e) => setSample(e.target.value)} placeholder="Can I get the link?" />
              </label>
              {test && (
                <span role="status" className={`mt-1.5 block ${test.matched ? 'text-emerald-700' : 'text-zinc-600'}`}>
                  {test.matched ? (test.keyword ? `✓ Matches “${test.keyword}”` : '✓ Matches') : test.excluded ? `No reply: “${test.excluded}” is excluded.` : 'No match: this comment gets no reply.'}
                </span>
              )}
            </div>
          </Section>

          <Section title="Reply under the comment" hint="Each comment gets one of these, so your replies don’t all look the same.">
            {replies.map((reply, i) => (
              <div key={i} className="flex gap-2">
                <input
                  aria-label={`Reply ${i + 1}`}
                  className={INPUT}
                  value={reply}
                  maxLength={limits.publicReply}
                  onChange={(e) => setReplies((now) => now.map((r, j) => (j === i ? e.target.value : r)))}
                />
                {(replies.length > 1 || dmText.trim()) && (
                  <button
                    type="button"
                    aria-label={`Remove reply ${i + 1}`}
                    onClick={() => setReplies((now) => now.filter((_, j) => j !== i))}
                    className="size-11 shrink-0 rounded-full text-xl text-zinc-500 hover:bg-zinc-100"
                  >
                    ×
                  </button>
                )}
              </div>
            ))}
            <Button type="button" variant="secondary" size="sm" className="w-auto!" onClick={() => setReplies((now) => [...now, ''])}>
              Add a reply
            </Button>
          </Section>

          <Section title="Private message" hint="Instagram allows one private message for each comment, within 7 days of it. Leave it empty to only reply.">
            <div className="flex flex-wrap gap-4">
              <Choice name="dmMode" checked={!askFirst} onChange={() => setDmMode('text')}>
                Send the link right away
              </Choice>
              <Choice name="dmMode" checked={askFirst} onChange={() => setDmMode('button')}>
                Ask first
              </Choice>
            </div>
            {askFirst && (
              <p className="text-sm text-zinc-600">
                {siteConfig.name} sends a message with a button. When they tap it, the link follows, within 24 hours.
              </p>
            )}
            <label className="block text-sm">
              <span className="mb-1.5 block font-medium text-zinc-700">{askFirst ? 'First message' : 'Message'}</span>
              <textarea
                className={TEXTAREA}
                rows={3}
                value={dmText}
                maxLength={askFirst ? limits.buttonText : limits.message}
                onChange={(e) => setDmText(e.target.value)}
                placeholder={askFirst ? 'Want the recipe? Tap below and I’ll send it.' : 'Here’s the recipe, enjoy!'}
              />
            </label>
            {askFirst && <Field label="Button" value={dmButtonLabel} onChange={(e) => setDmButtonLabel(e.target.value)} maxLength={MAX_BUTTON_LABEL_LENGTH} />}
            <div className="text-sm">
              <label className="block">
                <span className="mb-1.5 block font-medium text-zinc-700">{askFirst ? 'Link' : 'Link (optional)'}</span>
                <input
                  className={INPUT}
                  type="url"
                  inputMode="url"
                  value={linkUrl}
                  maxLength={MAX_LINK_LENGTH}
                  onChange={(e) => setLinkUrl(e.target.value)}
                  placeholder="https://…"
                  aria-describedby={`${ids}-link`}
                />
              </label>
              <span id={`${ids}-link`} className="mt-1.5 block text-zinc-500">
                {askFirst ? 'Sent after the tap, behind its own button.' : 'Added on its own line after the message.'}
              </span>
            </div>
            {askFirst && (
              <>
                <label className="block text-sm">
                  <span className="mb-1.5 block font-medium text-zinc-700">Message with the link</span>
                  <textarea
                    className={TEXTAREA}
                    rows={2}
                    value={linkDmText}
                    maxLength={limits.buttonText}
                    onChange={(e) => setLinkDmText(e.target.value)}
                  />
                </label>
                <Field label="Link button" value={linkButtonLabel} onChange={(e) => setLinkButtonLabel(e.target.value)} maxLength={MAX_BUTTON_LABEL_LENGTH} />
              </>
            )}
          </Section>

          <Section title="Watermark">
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className={CHECKBOX}
                checked={watermark}
                disabled={!canRemoveWatermark}
                onChange={(e) => setWatermarkChoice(e.target.checked)}
              />
              Add “sent with {WATERMARK_HOST}”
            </label>
            {!canRemoveWatermark && (
              <p className="text-sm text-zinc-500">
                Removing it needs a paid plan.{' '}
                <Link to="/billing" search={{ brand: brandId }} className="font-medium text-brand-700 underline-offset-2 hover:underline">
                  See plans
                </Link>
              </p>
            )}
          </Section>

          <FormError message={error} />
          <div className="flex gap-3">
            <Link to="/replies" className={buttonClass('secondary')}>
              Cancel
            </Link>
            <Button type="submit" className="w-auto!" disabled={pending}>
              {pending ? 'Saving…' : 'Save rule'}
            </Button>
          </div>
        </form>

        <aside aria-label="Preview" className={`h-fit space-y-3 p-4 md:sticky md:top-6 ${CARD}`}>
          <p className="text-xs font-medium tracking-wide text-zinc-500 uppercase">Preview</p>
          <div className="rounded-2xl bg-zinc-50 p-3 text-sm">
            <span className="font-medium">maya_k</span> {sample.trim() || (trigger === 'keywords' ? `${keywords[0] ?? 'link'} please!` : 'Love this!')}
          </div>
          {test && !test.matched ? (
            <p className="text-sm text-zinc-500">No reply: {test.excluded ? `“${test.excluded}” is excluded.` : 'the comment has none of your keywords.'}</p>
          ) : (
            <>
              {rule.publicReplies.length > 0 && (
                <div className="ml-6 rounded-2xl bg-brand-50 p-3 text-sm wrap-anywhere whitespace-pre-line">
                  <span className="font-medium">{handle}</span> {publicReplyText(rule.publicReplies[0], watermark)}
                </div>
              )}
              {rule.dmText && (
                <div className="space-y-1">
                  <p className="text-xs text-zinc-500">
                    <span aria-hidden="true">✉ </span>Private message to maya_k
                  </p>
                  {askFirst ? (
                    <>
                      <MessageBubble text={buttonMessageText(rule.dmText, watermark)} button={rule.dmButtonLabel} />
                      <p className="pt-2 text-xs text-zinc-500">After they tap</p>
                      <MessageBubble text={buttonMessageText(rule.linkDmText ?? '', watermark)} button={rule.linkButtonLabel} />
                    </>
                  ) : (
                    <MessageBubble text={privateReplyText(rule.dmText, rule.linkUrl, watermark)} />
                  )}
                </div>
              )}
            </>
          )}
        </aside>
      </div>
    </main>
  )
}
