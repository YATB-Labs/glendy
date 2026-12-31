// Reply rules on /replies and their editor (docs/design/auto-replies.md, "Rules").
import { Link, useNavigate, useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useId, useState, type ReactNode } from 'react'
import { useI18n } from '#/i18n/react'
import type { I18n, PlainKey } from '#/i18n/translate'
import {
  buttonMessageText,
  KEYWORD_COMMA,
  matchRule,
  MAX_BUTTON_LABEL_LENGTH,
  MAX_KEYWORD_LENGTH,
  MAX_LINK_LENGTH,
  privateReplyText,
  publicReplyText,
  replyContentProblems,
  replyLimits,
  type ReplyDmMode,
  type ReplyProblem,
  type ReplyRuleError,
  type ReplyTrigger,
} from '#/lib/replies'
import type { CallPlanView } from '#/server/billing/call-plan'
import type { RepliesOverview } from '#/server/replies/overview'
import { createRule, deleteRule, getReplyPosts, setRuleStatus, updateRule } from '#/server/replies/functions'
import { WatermarkDialog } from './billing/watermark-addon'
import { GlendyMark } from './glendy-mark'
import { Button, buttonClass, CARD, CHECKBOX, Field, FormError, INPUT, Picker, TEXTAREA } from './ui'

type Account = RepliesOverview['accounts'][number]
type Rule = Account['rules'][number]

const SAMPLE_COMMENTER = 'maya_k'
const LINK_PLACEHOLDER = 'https://…'

const RULE_ERROR = {
  not_found: 'replies.errorNotFound',
  replies_off: 'replies.errorRepliesOff',
  all_posts_taken: 'replies.errorAllPostsTaken',
  post_taken: 'replies.errorPostTaken',
  next_post_taken: 'replies.errorNextPostTaken',
  view_off: 'replies.errorViewOff',
  keyword_taken: 'replies.errorKeywordTaken',
  account_taken: 'replies.errorAccountTaken',
  plan_required: 'replies.errorAddonRequired',
} as const satisfies Record<ReplyRuleError, PlainKey>

const ruleError = (t: I18n['t'], { error, keyword }: { error: ReplyRuleError; keyword?: string }) =>
  keyword ? t('replies.errorKeywordTakenNamed', { keyword }) : t(RULE_ERROR[error])

const PROBLEM = {
  reply_or_message: 'replies.problemReplyOrMessage',
  message_for_link: 'replies.problemMessageForLink',
  link_https: 'replies.problemHttpsLink',
  message_bytes: 'replies.problemMessageBytes',
  keyword_missing: 'replies.problemKeywordMissing',
  button_missing: 'replies.problemButtonMissing',
  first_message_missing: 'replies.problemFirstMessageMissing',
  link_missing: 'replies.problemLinkMissing',
  link_message_missing: 'replies.problemLinkMessageMissing',
} as const satisfies Partial<Record<ReplyProblem['code'], PlainKey>>
const LIMIT_PROBLEM = {
  reply_length: 'replies.problemReplyLength',
  message_and_link_length: 'replies.problemMessageAndLinkLength',
  link_message_and_link_length: 'replies.problemLinkMessageAndLinkLength',
  button_length: 'replies.problemButtonLength',
  first_message_length: 'replies.problemFirstMessageLength',
  link_message_length: 'replies.problemLinkMessageLength',
} as const

function problemText(t: I18n['t'], problem: ReplyProblem) {
  if (problem.code === 'keyword_excluded') return t('replies.problemKeywordExcluded', { keyword: problem.keyword })
  if ('limit' in problem) return t(LIMIT_PROBLEM[problem.code], { limit: problem.limit })
  return t(PROBLEM[problem.code])
}

const keywordList = (text: string) =>
  text
    .split(KEYWORD_COMMA)
    .map((k) => k.trim())
    .filter(Boolean)

const quoted = (words: string[]) => words.map((k) => `“${k}”`).join(', ')

function triggerText(t: I18n['t'], rule: Pick<Rule, 'trigger' | 'keywords' | 'excludeKeywords'>) {
  const text = rule.trigger === 'any_comment' ? t('replies.anyComment') : quoted(rule.keywords)
  return rule.excludeKeywords.length ? t('replies.triggerExcept', { keywords: text, words: quoted(rule.excludeKeywords) }) : text
}

/** The posts a rule answers on, as the rules list and the editor name them. */
const targetText = (t: I18n['t'], target: Rule['target'], caption?: string | null) =>
  target === 'all_posts' ? t('replies.allPosts') : target === 'next_post' ? t('replies.nextPost') : caption || t('replies.onePost')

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
  const { t } = useI18n()
  const label = targetText(t, rule.target, rule.caption)
  const trigger = triggerText(t, rule)

  async function run(action: () => Promise<{ ok: true } | { ok: false; error: ReplyRuleError; keyword?: string }>) {
    setPending(true)
    setError(null)
    try {
      const result = await action()
      if (!result.ok) setError(ruleError(t, result))
      await router.invalidate()
    } catch {
      setError(t('replies.ruleActionFailed'))
    } finally {
      setPending(false)
    }
  }

  return (
    <li aria-label={t('replies.ruleLabel', { target: label, trigger })} className="space-y-2 py-3">
      <div className="flex flex-wrap items-center gap-3">
        {rule.target === 'post' && <PostThumb postId={rule.postId} hasCover={rule.hasCover} />}
        <div className="min-w-[70%] flex-1 sm:min-w-0">
          <p className="truncate text-sm font-medium">{label}</p>
          <p className="text-sm wrap-anywhere text-zinc-600 sm:truncate">
            {trigger}
            {rule.dmText && ` · ${t(rule.dmMode === 'button' ? 'replies.ruleAsksFirst' : 'replies.ruleSendsMessage')}`}
          </p>
        </div>
        <span
          className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${rule.status === 'active' ? 'bg-emerald-50 text-emerald-800' : 'bg-zinc-100 text-zinc-700'}`}
        >
          {t(rule.status === 'active' ? 'replies.ruleOn' : 'replies.rulePaused')}
        </span>
        <Link to="/replies/$ruleId" params={{ ruleId: rule.id }} className={buttonClass('secondary', 'sm')}>
          {t('common.edit')}
        </Link>
        <Button
          variant="secondary"
          size="sm"
          className="w-auto!"
          disabled={pending}
          onClick={() => run(() => setStatus({ data: { ruleId: rule.id, status: rule.status === 'active' ? 'paused' : 'active' } }))}
        >
          {t(rule.status === 'active' ? 'replies.rulePause' : 'replies.ruleResume')}
        </Button>
        {!confirming && (
          <button type="button" onClick={() => setConfirming(true)} className="text-[13px] text-zinc-600 underline hover:text-zinc-900">
            {t('common.delete')}
          </button>
        )}
      </div>
      {confirming && (
        <div className="flex flex-wrap items-center justify-end gap-2 rounded-2xl border border-zinc-200 p-3 text-sm">
          <span className="me-auto text-zinc-700">{t('replies.ruleConfirmDelete')}</span>
          <Button variant="secondary" size="sm" className="w-auto!" onClick={() => setConfirming(false)} disabled={pending}>
            {t('replies.ruleKeep')}
          </Button>
          <Button variant="danger" size="sm" className="w-auto!" disabled={pending} onClick={() => run(() => remove({ data: { ruleId: rule.id } }))}>
            {t('replies.ruleDelete')}
          </Button>
        </div>
      )}
      <FormError message={error} />
    </li>
  )
}

/** An account's rules, or the nudge to make the first one. `mascot`: this account's nudge is the page's one moment. */
export function AccountRules({ account, mascot }: { account: Account; mascot: boolean }) {
  const { t } = useI18n()
  const canAdd = account.replies === 'on' || account.replies === 'pending'
  if (account.rules.length === 0) {
    if (!canAdd) return null
    return (
      <div className="mt-3 rounded-3xl border-2 border-dashed border-zinc-200 px-6 py-8 text-center">
        {mascot && <GlendyMark size={56} mood="happy" className="mx-auto mb-3" />}
        <h3 className="font-semibold tracking-tight">{t('replies.emptyTitle')}</h3>
        <p className="mx-auto mt-1 max-w-sm text-sm text-zinc-600">{t('replies.emptyText')}</p>
        <Link to="/replies/new" search={{ connection: account.connectionId }} className={`mt-4 ${buttonClass()}`}>
          {t('replies.newRule')}
        </Link>
      </div>
    )
  }
  return (
    <div className="mt-3">
      <ul aria-label={t('replies.rulesFor', { name: account.handle ? `@${account.handle}` : t('replies.thisAccount') })} className="divide-y divide-zinc-100">
        {account.rules.map((rule) => (
          <RuleRow key={rule.id} rule={rule} />
        ))}
      </ul>
      {canAdd && (
        <Link to="/replies/new" search={{ connection: account.connectionId }} className={`mt-2 ${buttonClass('secondary', 'sm')}`}>
          {t('replies.newRule')}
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
  const { t } = useI18n()
  return (
    <div className="overflow-hidden rounded-2xl bg-zinc-900 text-sm text-white">
      <p dir="auto" className="p-3 wrap-anywhere whitespace-pre-line">{text}</p>
      {button !== undefined && <p className="border-t border-white/15 px-3 py-2 text-center font-medium">{button || t('replies.button')}</p>}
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
  const { t } = useI18n()
  const [posts, setPosts] = useState<EditorPost[] | null>(null)
  const [next, setNext] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function more(cursor?: string) {
    setLoading(true)
    setError(null)
    try {
      const page = await load({ data: { brandId, connectionId, cursor } })
      if (!page.ok) return setError(t(RULE_ERROR[page.error]))
      setPosts((now) => [...(cursor ? (now ?? []) : []), ...page.posts])
      setNext(page.next)
    } catch {
      setError(t('replies.errorLoadPosts'))
    } finally {
      setLoading(false)
    }
  }

  if (posts === null) {
    return (
      <div className="space-y-2">
        {picked && <p className="text-sm text-zinc-700">{t('replies.pickerChosen')}</p>}
        <Button type="button" variant="secondary" size="sm" className="w-auto!" onClick={() => more()} disabled={loading}>
          {t(loading ? 'replies.pickerFinding' : picked ? 'replies.pickerAnother' : 'replies.pickerChoose')}
        </Button>
        <FormError message={error} />
      </div>
    )
  }
  if (posts.length === 0) {
    return <p className="text-sm text-zinc-600">{t('replies.pickerEmpty')}</p>
  }
  return (
    <div className="space-y-3">
      <ul aria-label={t('replies.sectionPosts')} className="grid grid-cols-3 gap-2 sm:grid-cols-4">
        {posts.map((p) => (
          <li key={p.mediaId}>
            <button
              type="button"
              aria-pressed={picked === p.mediaId}
              aria-label={p.caption || t('replies.pickerUntitled')}
              onClick={() => onPick(p.mediaId)}
              className={`block w-full overflow-hidden rounded-2xl border-2 text-start transition-colors ${picked === p.mediaId ? 'border-brand-600' : 'border-transparent hover:border-zinc-200'}`}
            >
              {p.hasCover ? (
                <img src={`/api/posts/${p.postId}/cover`} alt="" loading="lazy" className="aspect-[4/5] w-full bg-zinc-100 object-cover" />
              ) : (
                <span className="block aspect-[4/5] w-full bg-zinc-100" />
              )}
              <span className="block truncate px-1.5 py-1 text-xs text-zinc-600">{p.caption || t('replies.pickerUntitled')}</span>
            </button>
          </li>
        ))}
      </ul>
      {next && (
        <Button type="button" variant="secondary" size="sm" className="w-auto!" onClick={() => more(next)} disabled={loading}>
          {t(loading ? 'common.loading' : 'replies.pickerMore')}
        </Button>
      )}
      <FormError message={error} />
    </div>
  )
}

type RuleEditorProps = {
  brand: { id: string; name: string }
  /** Whether the brand may send without the watermark: the auto-reply add-on, or billing off. */
  canRemoveWatermark: boolean
  /** Without it, whoever needs the add-on has to ask an owner or admin. */
  canManageBilling: boolean
  /** For the add-on's offer: the brand's monthly plan, and how many people it is or would be for. Null when there is nothing to offer. */
  billing: { plan: CallPlanView | null; members: number } | null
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
export function RuleEditor({ brand, canRemoveWatermark, canManageBilling, billing, accounts, initial }: RuleEditorProps) {
  const brandId = brand.id
  const navigate = useNavigate()
  const create = useServerFn(createRule)
  const update = useServerFn(updateRule)
  const { t } = useI18n()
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
  const [dmButtonLabel, setDmButtonLabel] = useState(initial.dmButtonLabel ?? t('replies.defaultButton'))
  const [linkDmText, setLinkDmText] = useState(initial.linkDmText ?? t('replies.defaultLinkMessage'))
  const [linkButtonLabel, setLinkButtonLabel] = useState(initial.linkButtonLabel ?? t('replies.defaultLinkButton'))
  const askFirst = dmMode === 'button'
  const [watermarkChoice, setWatermarkChoice] = useState(initial.watermark ?? true)
  // Unticking the locked box offers the add-on. The choice stands meanwhile, so the box unticks once the add-on is on.
  const [offered, setOffered] = useState(false)
  // Without the add-on every send is signed, so the form saves, checks and previews it that way.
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
  const handle = accountHandle ?? t('replies.previewYou')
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
  const problem = replyContentProblems({ ...rule, linkUrl: linkUrl.trim() || null })[0]
  const missing = [...keywords, ...excludeKeywords].some((k) => k.length > MAX_KEYWORD_LENGTH)
    ? t('replies.problemKeywordLength', { limit: MAX_KEYWORD_LENGTH })
    : problem
      ? problemText(t, problem)
      : target === 'post' && !mediaId
        ? t('replies.errorChoosePost')
        : null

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
        setError(ruleError(t, result))
        setPending(false)
        return
      }
      await navigate({ to: '/replies' })
    } catch {
      setError(t('replies.errorSaveFailed'))
      setPending(false)
    }
  }

  return (
    <main className="mx-auto max-w-5xl px-4 pt-10 pb-20">
      <Link to="/replies" className="text-sm text-zinc-600 hover:text-zinc-900">
        {t('replies.backToReplies')}
      </Link>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">{t(editing ? 'replies.editRule' : 'replies.newRule')}</h1>
      <div className="mt-8 grid gap-8 md:grid-cols-[1fr_20rem]">
        <form
          noValidate
          className="space-y-8"
          onSubmit={(e) => {
            e.preventDefault()
            void save()
          }}
        >
          <Section title={t('replies.sectionAccount')}>
            {editing || accounts.length < 2 ? (
              <p className="text-sm text-zinc-700"><bdi>{accountHandle ? `@${accountHandle}` : t('replies.instagramAccount')}</bdi></p>
            ) : (
              <Picker
                label={t('replies.sectionAccount')}
                hideLabel
                value={connectionId}
                options={accounts.map((a) => ({ value: a.connectionId, label: a.handle ? `@${a.handle}` : t('replies.instagramAccount') }))}
                onChange={(value) => {
                  setConnectionId(value)
                  setMediaId(null)
                }}
              />
            )}
          </Section>

          <Section title={t('replies.sectionPosts')} hint={t('replies.sectionPostsHint')}>
            {editing ? (
              <p className="text-sm text-zinc-700">{targetText(t, target, initial.caption)}</p>
            ) : (
              <>
                <div className="flex flex-wrap gap-4">
                  <Choice name="target" checked={target === 'all_posts'} onChange={() => setTarget('all_posts')}>
                    {t('replies.allPosts')}
                  </Choice>
                  <Choice name="target" checked={target === 'post'} onChange={() => setTarget('post')}>
                    {t('replies.onePost')}
                  </Choice>
                  <Choice name="target" checked={target === 'next_post'} onChange={() => setTarget('next_post')}>
                    {t('replies.nextPost')}
                  </Choice>
                </div>
                {target === 'post' && <PostPicker key={connectionId} brandId={brandId} connectionId={connectionId} picked={mediaId} onPick={setMediaId} />}
              </>
            )}
          </Section>

          <Section title={t('replies.sectionWhen')}>
            <div className="flex flex-wrap gap-4">
              <Choice name="trigger" checked={trigger === 'keywords'} onChange={() => setTrigger('keywords')}>
                {t('replies.whenKeyword')}
              </Choice>
              <Choice name="trigger" checked={trigger === 'any_comment'} onChange={() => setTrigger('any_comment')}>
                {t('replies.whenAny')}
              </Choice>
            </div>
            {trigger === 'keywords' && (
              <div className="text-sm">
                <label className="block">
                  <span className="mb-1.5 block font-medium text-zinc-700">{t('replies.keywords')}</span>
                  <input
                    className={INPUT}
                    value={keywordText}
                    onChange={(e) => setKeywordText(e.target.value)}
                    placeholder={t('replies.keywordsPlaceholder')}
                    aria-describedby={`${ids}-keywords`}
                  />
                </label>
                <span id={`${ids}-keywords`} className="mt-1.5 block text-zinc-500">
                  {t('replies.keywordsHint')}
                </span>
              </div>
            )}
            <Field label={t('replies.excludeWords')} value={excludeText} onChange={(e) => setExcludeText(e.target.value)} placeholder={t('replies.excludePlaceholder')} />
            <div className="text-sm">
              <label className="block">
                <span className="mb-1.5 block font-medium text-zinc-700">{t('replies.tryComment')}</span>
                <input className={INPUT} value={sample} onChange={(e) => setSample(e.target.value)} placeholder={t('replies.tryPlaceholder')} />
              </label>
              {test && (
                <span role="status" className={`mt-1.5 block ${test.matched ? 'text-emerald-700' : 'text-zinc-600'}`}>
                  {test.matched
                    ? test.keyword
                      ? t('replies.testMatchesKeyword', { keyword: test.keyword })
                      : t('replies.testMatches')
                    : test.excluded
                      ? t('replies.testExcluded', { word: test.excluded })
                      : t('replies.testNoMatch')}
                </span>
              )}
            </div>
          </Section>

          <Section title={t('replies.sectionReply')} hint={t('replies.sectionReplyHint')}>
            {replies.map((reply, i) => (
              <div key={i} className="flex gap-2">
                <input
                  aria-label={t('replies.replyNumber', { number: i + 1 })}
                  className={INPUT}
                  value={reply}
                  maxLength={limits.publicReply}
                  onChange={(e) => setReplies((now) => now.map((r, j) => (j === i ? e.target.value : r)))}
                />
                {(replies.length > 1 || dmText.trim()) && (
                  <button
                    type="button"
                    aria-label={t('replies.removeReply', { number: i + 1 })}
                    onClick={() => setReplies((now) => now.filter((_, j) => j !== i))}
                    className="size-11 shrink-0 rounded-full text-xl text-zinc-500 hover:bg-zinc-100"
                  >
                    ×
                  </button>
                )}
              </div>
            ))}
            <Button type="button" variant="secondary" size="sm" className="w-auto!" onClick={() => setReplies((now) => [...now, ''])}>
              {t('replies.addReply')}
            </Button>
          </Section>

          <Section title={t('replies.sectionMessage')} hint={t('replies.sectionMessageHint')}>
            <div className="flex flex-wrap gap-4">
              <Choice name="dmMode" checked={!askFirst} onChange={() => setDmMode('text')}>
                {t('replies.sendRightAway')}
              </Choice>
              <Choice name="dmMode" checked={askFirst} onChange={() => setDmMode('button')}>
                {t('replies.askFirst')}
              </Choice>
            </div>
            {askFirst && (
              <p className="text-sm text-zinc-600">
                {t('replies.askFirstHint')}
              </p>
            )}
            <label className="block text-sm">
              <span className="mb-1.5 block font-medium text-zinc-700">{t(askFirst ? 'replies.firstMessage' : 'replies.message')}</span>
              <textarea
                className={TEXTAREA}
                rows={3}
                value={dmText}
                maxLength={askFirst ? limits.buttonText : limits.message}
                onChange={(e) => setDmText(e.target.value)}
                placeholder={t(askFirst ? 'replies.firstMessagePlaceholder' : 'replies.messagePlaceholder')}
              />
            </label>
            {askFirst && <Field label={t('replies.button')} value={dmButtonLabel} onChange={(e) => setDmButtonLabel(e.target.value)} maxLength={MAX_BUTTON_LABEL_LENGTH} />}
            <div className="text-sm">
              <label className="block">
                <span className="mb-1.5 block font-medium text-zinc-700">{t(askFirst ? 'replies.link' : 'replies.linkOptional')}</span>
                <input
                  className={INPUT}
                  type="url"
                  inputMode="url"
                  value={linkUrl}
                  maxLength={MAX_LINK_LENGTH}
                  onChange={(e) => setLinkUrl(e.target.value)}
                  placeholder={LINK_PLACEHOLDER}
                  aria-describedby={`${ids}-link`}
                />
              </label>
              <span id={`${ids}-link`} className="mt-1.5 block text-zinc-500">
                {t(askFirst ? 'replies.linkHintAskFirst' : 'replies.linkHint')}
              </span>
            </div>
            {askFirst && (
              <>
                <label className="block text-sm">
                  <span className="mb-1.5 block font-medium text-zinc-700">{t('replies.linkMessage')}</span>
                  <textarea
                    className={TEXTAREA}
                    rows={2}
                    value={linkDmText}
                    maxLength={limits.buttonText}
                    onChange={(e) => setLinkDmText(e.target.value)}
                  />
                </label>
                <Field label={t('replies.linkButton')} value={linkButtonLabel} onChange={(e) => setLinkButtonLabel(e.target.value)} maxLength={MAX_BUTTON_LABEL_LENGTH} />
              </>
            )}
          </Section>

          <Section title={t('replies.watermark')}>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className={CHECKBOX}
                checked={watermark}
                disabled={!canRemoveWatermark && !canManageBilling}
                aria-haspopup={canRemoveWatermark || !canManageBilling ? undefined : 'dialog'}
                onChange={(e) => {
                  setWatermarkChoice(e.target.checked)
                  setOffered(!canRemoveWatermark)
                }}
              />
              {t('replies.watermarkAdd')}
            </label>
            {!canRemoveWatermark && !canManageBilling && <p className="mt-1.5 text-xs text-zinc-500">{t('replies.watermarkAsk')}</p>}
          </Section>

          <FormError message={error} />
          <div className="flex gap-3">
            <Link to="/replies" className={buttonClass('secondary')}>
              {t('common.cancel')}
            </Link>
            <Button type="submit" className="w-auto!" disabled={pending}>
              {t(pending ? 'common.saving' : 'replies.saveRule')}
            </Button>
          </div>
        </form>
        {offered && !canRemoveWatermark && billing && (
          <WatermarkDialog
            brandId={brandId}
            plan={billing.plan}
            members={billing.members}
            sample={{ name: accountHandle ?? brand.name, text: rule.publicReplies[0] ?? rule.dmText ?? t('replies.defaultReplyThanks') }}
            onClose={() => {
              setOffered(false)
              setWatermarkChoice(true)
            }}
          />
        )}

        <aside aria-label={t('common.preview')} className={`h-fit space-y-3 p-4 md:sticky md:top-6 ${CARD}`}>
          <p className="text-xs font-medium tracking-wide text-zinc-500 uppercase">{t('common.preview')}</p>
          <p dir="auto" className="rounded-2xl bg-zinc-50 p-3 text-sm">
            <bdi className="font-medium">{SAMPLE_COMMENTER}</bdi>{' '}
            {sample.trim() || (trigger === 'keywords' ? t('replies.previewComment', { keyword: keywords[0] ?? t('replies.previewKeyword') }) : t('replies.previewAnyComment'))}
          </p>
          {test && !test.matched ? (
            <p className="text-sm text-zinc-500">{test.excluded ? t('replies.testExcluded', { word: test.excluded }) : t('replies.previewNoKeyword')}</p>
          ) : (
            <>
              {rule.publicReplies.length > 0 && (
                <div className="ms-6 rounded-2xl bg-brand-50 p-3 text-sm wrap-anywhere whitespace-pre-line">
                  <p dir="auto">
                    <bdi className="font-medium">{handle}</bdi> {publicReplyText(rule.publicReplies[0], watermark)}
                  </p>
                </div>
              )}
              {rule.dmText && (
                <div className="space-y-1">
                  <p className="text-xs text-zinc-500">
                    <span aria-hidden="true">✉ </span>
                    {t('replies.previewMessageTo', { name: SAMPLE_COMMENTER })}
                  </p>
                  {askFirst ? (
                    <>
                      <MessageBubble text={buttonMessageText(rule.dmText, watermark)} button={rule.dmButtonLabel} />
                      <p className="pt-2 text-xs text-zinc-500">{t('replies.previewAfterTap')}</p>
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
