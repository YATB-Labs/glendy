import { describe, expect, it } from 'vitest'
import { matchComment, privateReplyText, replyContentProblems, replyRuleContent, savedKeywords, selectReplyRule, validReplyLink } from './replies'

describe('matchComment', () => {
  it.each([
    ['Café, please', 'cafe', true],
    ['decafé', 'cafe', false],
    ['send the recipe!', 'the recipe', true],
    ['Link please!', 'link', true],
    ['linkage', 'link', false],
    ['foo#link', '#link', false],
    ['please #link', '#link', true],
    ['thanks👍🏽great', '👍🏽', true],
    ['a1️⃣b', '1', false],
    ['a1️⃣b', '1️⃣', true],
    ['Is (a+b) okay?', '(a+b)', true],
    ['ＬＩＮＫ', 'link', true],
  ])('matches %j against %j as %s', (text, keyword, expected) => {
    expect(matchComment(text, 'keywords', [keyword]).matched).toBe(expected)
  })

  it('matches every comment for Any comment', () => {
    expect(matchComment('hi', 'any_comment', [])).toEqual({ matched: true })
  })
})

describe('selectReplyRule', () => {
  it('prefers a matching rule for the post, then the all-posts rule', () => {
    const all = { target: 'all_posts', mediaId: null, trigger: 'any_comment', keywords: [] } as const
    const post = { target: 'post', mediaId: '1', trigger: 'keywords', keywords: ['recipe'] } as const
    expect(selectReplyRule('1', 'recipe please', [all, post])).toBe(post)
    expect(selectReplyRule('1', 'link please', [all, post])).toBe(all)
    expect(selectReplyRule('2', 'recipe please', [all, post])).toBe(all)
    expect(selectReplyRule('2', 'recipe please', [post])).toBeUndefined()
  })
})

describe('replyRuleContent', () => {
  it('needs a keyword for a keyword rule, and one to three replies', () => {
    expect(replyRuleContent.safeParse({ trigger: 'keywords', keywords: ['  '], publicReplies: ['hi'] }).success).toBe(false)
    expect(replyRuleContent.safeParse({ trigger: 'any_comment', keywords: [], publicReplies: [] }).success).toBe(false)
    expect(replyRuleContent.safeParse({ trigger: 'any_comment', keywords: [], publicReplies: ['a', 'b', 'c', 'd'] }).success).toBe(false)
    expect(replyRuleContent.safeParse({ trigger: 'keywords', keywords: ['Link'], publicReplies: ['hi'] }).success).toBe(true)
  })

  it('saves keywords normalized and once, and none for Any comment', () => {
    expect(savedKeywords('keywords', ['Link', 'link ', 'Café'])).toEqual(['link', 'cafe'])
    expect(savedKeywords('any_comment', ['link'])).toEqual([])
  })
})

describe('the private message in a rule', () => {
  const base = { trigger: 'any_comment' as const, keywords: [], publicReplies: [] as string[] }
  const ok = (v: Record<string, unknown>) => replyRuleContent.safeParse({ ...base, ...v }).success

  it('allows a message-only rule, but not an empty one or a link without a message', () => {
    expect(ok({ dmText: 'Here you go' })).toBe(true)
    expect(ok({})).toBe(false)
    expect(ok({ publicReplies: ['hi'], linkUrl: 'https://glendy.ai' })).toBe(false)
  })

  it('takes only an https link, and keeps the message with its link within 900 characters', () => {
    expect(validReplyLink('https://glendy.ai/x')).toBe(true)
    expect(validReplyLink('http://glendy.ai')).toBe(false)
    expect(validReplyLink('https://user:pw@glendy.ai')).toBe(false)
    expect(ok({ dmText: 'a'.repeat(880), linkUrl: 'https://glendy.ai/' + 'b'.repeat(30) })).toBe(false)
    expect(privateReplyText('Hi', 'https://glendy.ai')).toBe('Hi\nhttps://glendy.ai')
    expect(validReplyLink('https://glendy.ai/a b')).toBe(false)
    expect(validReplyLink('https://glendy.ai/\u0007')).toBe(false)
  })

  it('Ask first needs the first message and its button, the link, and the link message with its button', () => {
    const askFirst = {
      dmMode: 'button',
      dmText: 'Want the recipe?',
      dmButtonLabel: 'Send it',
      linkUrl: 'https://glendy.ai/recipe',
      linkDmText: 'Here you go!',
      linkButtonLabel: 'Open recipe',
    }
    expect(ok(askFirst)).toBe(true)
    const paths = (change: Record<string, unknown>) =>
      replyContentProblems({ ...base, ...askFirst, ...change } as Parameters<typeof replyContentProblems>[0]).map((p) => p.path)
    expect(paths({ dmText: null, dmButtonLabel: null, linkUrl: null, linkDmText: null, linkButtonLabel: null })).toEqual([
      'dmText',
      'dmButtonLabel',
      'linkUrl',
      'linkDmText',
      'linkButtonLabel',
    ])
    expect(paths({ dmButtonLabel: 'x'.repeat(21), linkUrl: 'http://glendy.ai', dmText: 'a'.repeat(641) })).toEqual(['dmText', 'dmButtonLabel', 'linkUrl'])
    // The link message must also fit one private message with its link: it goes out that way if the button is refused.
    expect(paths({ linkDmText: 'a'.repeat(600), linkUrl: 'https://glendy.ai/' + 'b'.repeat(300) })).toEqual(['linkDmText'])
    const emoji = replyContentProblems({ ...base, ...askFirst, linkDmText: '😀'.repeat(300) } as Parameters<typeof replyContentProblems>[0])
    expect(emoji.map((p) => p.message)).toEqual([expect.stringMatching(/bytes/)])
    // Ask first's parts don't matter for a rule that sends the link right away.
    expect(replyContentProblems({ ...base, dmText: 'Here', linkUrl: null, dmMode: 'text', dmButtonLabel: 'x'.repeat(40) })).toEqual([])
  })

  it('counts bytes too: 300 emoji are under 900 characters but over 1,000 bytes', () => {
    expect(ok({ dmText: '😀'.repeat(300) })).toBe(false)
    expect(replyContentProblems({ ...base, dmText: '😀'.repeat(300), linkUrl: null })[0].message).toMatch(/bytes/)
    expect(ok({ dmText: 'é'.repeat(400) })).toBe(true)
  })
})
