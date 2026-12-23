import { describe, expect, it } from 'vitest'
import {
  buttonMessageText,
  matchComment,
  SIGN_OFF,
  privateReplyText,
  publicReplyText,
  replyContentProblems,
  replyRuleContent,
  savedKeywords,
  selectReplyRule,
  validReplyLink,
} from './replies'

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
    ['❤️link', 'link', true],
    ['可以给我链接吗', '链接', true],
    ['リンクください', 'リンク', true],
    ['が', 'か', false],
    ['링크를 주세요', '링크', true],
    ['linkください', 'link', true],
    ['ขอลิงก์หน่อย', 'ลิงก์', true],
    ['दम', 'दाम', false],
    ['दाम क्या है?', 'दाम', true],
    ['दामाद', 'दाम', false],
    ['رَابِط من فضلك', 'رابط', true],
    ['Ёлка', 'елка', true],
  ])('matches %j against %j as %s', (text, keyword, expected) => {
    expect(matchComment(text, 'keywords', [keyword]).matched).toBe(expected)
  })

  it('matches every comment for Any comment', () => {
    expect(matchComment('hi', 'any_comment', [])).toEqual({ matched: true })
  })
})

describe('selectReplyRule', () => {
  // Oldest first, as callers pass them: Any comment is older than both keyword rules.
  const any = { target: 'all_posts', mediaId: null, trigger: 'any_comment', excludeKeywords: [], keywords: [] } as const
  const link: Parameters<typeof selectReplyRule>[2][number] = { target: 'all_posts', mediaId: null, trigger: 'keywords', excludeKeywords: [], keywords: ['link'] }
  const recipe = { target: 'all_posts', mediaId: null, trigger: 'keywords', excludeKeywords: [], keywords: ['recipe'] } as const
  const phrase = { ...link, keywords: ['link recipe'] }
  const menu = { ...link, keywords: ['menu'] }
  const post = { target: 'post', mediaId: '1', trigger: 'keywords', excludeKeywords: [], keywords: ['recipe'] } as const
  const rules: (typeof link)[] = [any, link, recipe, post]

  it.each([
    ['the rule for the post, before any all-posts rule', '1', 'recipe please', rules, post],
    ['a keyword rule, before an older Any comment rule', '2', 'recipe please', rules, recipe],
    ['the longest matching keyword, so an older shorter one never hides it', '2', 'the link recipe please', [link, phrase], phrase],
    ['the oldest rule, when the matching keywords are as long', '2', 'link or menu', [link, menu], link],
    ['Any comment, when no keyword matches', '1', 'love this', rules, any],
    ['the next rule, when the first excludes a word the comment has', '2', 'link refund', [{ ...link, excludeKeywords: ['refund'] }, any], any],
    ['nothing for a rule still waiting for its post', '2', 'link', [{ ...link, target: 'next_post' as const }], undefined],
    ['nothing, when no rule matches', '2', 'love this', [link, recipe, post], undefined],
  ])('picks %s', (_, mediaId, text, from, expected) => {
    expect(selectReplyRule(mediaId, text, from)).toBe(expected)
  })
})

describe('replyRuleContent', () => {
  it('refuses a keyword its own excluded words rule out', () => {
    const rule = { trigger: 'keywords', keywords: ['free guide'], publicReplies: ['hi'] }
    expect(replyRuleContent.safeParse({ ...rule, excludeKeywords: ['refund'] }).success).toBe(true)
    expect(replyRuleContent.safeParse({ ...rule, excludeKeywords: ['Free'] }).success).toBe(false)
    // The editor would split it in two.
    expect(replyRuleContent.safeParse({ ...rule, excludeKeywords: ['no, thanks'] }).success).toBe(false)
    expect(replyRuleContent.safeParse({ ...rule, keywords: ['one，two'] }).success).toBe(false)
    expect(replyRuleContent.safeParse({ ...rule, keywords: ['واحد، اثنان'] }).success).toBe(false)
  })

  it('needs a keyword for a keyword rule, and any number of replies', () => {
    expect(replyRuleContent.safeParse({ trigger: 'keywords', keywords: ['  '], publicReplies: ['hi'] }).success).toBe(false)
    expect(replyRuleContent.safeParse({ trigger: 'any_comment', keywords: [], publicReplies: [] }).success).toBe(false)
    expect(replyRuleContent.safeParse({ trigger: 'any_comment', keywords: [], publicReplies: ['a', 'b', 'c', 'd'] }).success).toBe(true)
    expect(replyRuleContent.safeParse({ trigger: 'keywords', keywords: ['Link'], publicReplies: ['hi'] }).success).toBe(true)
  })

  it('saves keywords normalized and once, and none for Any comment', () => {
    expect(savedKeywords('keywords', ['Link', 'link ', 'Café'])).toEqual(['link', 'cafe'])
    expect(savedKeywords('any_comment', ['link'])).toEqual([])
  })
})

describe('the private message in a rule', () => {
  const base = { trigger: 'any_comment' as const, keywords: [], excludeKeywords: [] as string[], publicReplies: [] as string[], watermark: true }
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
    expect(privateReplyText('Hi', 'https://glendy.ai', false)).toBe('Hi\nhttps://glendy.ai')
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

describe('the watermark', () => {
  const bytes = (text: string) => new TextEncoder().encode(text).length
  const base = { trigger: 'any_comment' as const, keywords: [], excludeKeywords: [] as string[], publicReplies: [] as string[], dmText: null, linkUrl: null }
  const askFirst = {
    ...base,
    dmMode: 'button' as const,
    dmText: 'Want the recipe?',
    dmButtonLabel: 'Send it',
    linkUrl: 'https://glendy.ai/recipe',
    linkDmText: 'Here you go!',
    linkButtonLabel: 'Open recipe',
  }
  const messages = (value: Parameters<typeof replyContentProblems>[0]) => replyContentProblems(value).map((p) => p.message)

  it('signs the last line of each text glendy sends, in lowercase', () => {
    expect(SIGN_OFF).toBe('\n\nthis message was sent with glendy.ai')
    expect(publicReplyText('Sent!', true)).toBe('Sent!\n\nthis message was sent with glendy.ai')
    expect(publicReplyText('Sent!', false)).toBe('Sent!')
    expect(privateReplyText('Hi', 'https://glendy.ai/r', true)).toBe('Hi\nhttps://glendy.ai/r\n\nthis message was sent with glendy.ai')
    expect(privateReplyText('Hi', null, true)).toBe('Hi\n\nthis message was sent with glendy.ai')
    expect(buttonMessageText('Want it?', true)).toBe('Want it?\n\nthis message was sent with glendy.ai')
    expect(buttonMessageText('Want it?', false)).toBe('Want it?')
  })

  it('never cuts a public reply: a 300-character one saved before goes out signed', () => {
    expect(publicReplyText('a'.repeat(300), true)).toHaveLength(338)
  })

  it('cuts only the text, with "…", when a message saved before its watermark came back would not fit', () => {
    const link = 'https://glendy.ai/x'
    const long = privateReplyText('a'.repeat(880), link, true)
    expect(long).toHaveLength(900)
    expect(long.endsWith(`a…\n${link}${SIGN_OFF}`)).toBe(true)
    // 480 accented letters fit 1,000 bytes with the link, but not with the sign-off too.
    const accented = privateReplyText('é'.repeat(480), link, true)
    expect(bytes(accented)).toBeLessThanOrEqual(1000)
    expect(accented.endsWith(`é…\n${link}${SIGN_OFF}`)).toBe(true)
    // An emoji is cut whole, never split into broken halves.
    expect(privateReplyText('👍🏽'.repeat(250), null, true)).toMatch(/^(👍🏽)+…\n\nthis message/u)
    const button = buttonMessageText('a'.repeat(640), true)
    expect(button).toHaveLength(640)
    expect(button.endsWith(`a…${SIGN_OFF}`)).toBe(true)
  })

  it('sends a message unsigned rather than fail when even the link and sign-off alone would not fit', () => {
    const link = 'https://glendy.ai/' + 'b'.repeat(875)
    expect(privateReplyText('Hi', link, true)).toBe(`Hi\n${link}`)
  })

  it('keeps room for the sign-off while the watermark is on, and says the real limit', () => {
    expect(messages({ ...base, publicReplies: ['a'.repeat(263)], watermark: true })).toEqual(['Keep each reply to 262 characters.'])
    expect(messages({ ...base, publicReplies: ['a'.repeat(263)], watermark: false })).toEqual([])
    expect(messages({ ...base, dmText: 'a'.repeat(870), watermark: true })).toEqual(['Keep the message and its link to 862 characters.'])
    expect(messages({ ...base, dmText: 'a'.repeat(870), watermark: false })).toEqual([])
    expect(messages({ ...askFirst, dmText: 'a'.repeat(610), linkDmText: 'b'.repeat(610), watermark: true })).toEqual([
      'Keep the first message to 602 characters.',
      'Keep the link message to 602 characters.',
    ])
    expect(messages({ ...askFirst, dmText: 'a'.repeat(610), linkDmText: 'b'.repeat(610), watermark: false })).toEqual([])
    // The link message also goes out as one private message, signed, if Instagram refuses the button.
    const fallback = { ...askFirst, linkDmText: 'b'.repeat(560), linkUrl: 'https://glendy.ai/' + 'c'.repeat(300) }
    expect(messages({ ...fallback, watermark: true })).toEqual(['Keep the link message and its link to 862 characters.'])
    expect(messages({ ...fallback, watermark: false })).toEqual([])
  })

  it('is on unless a rule says otherwise', () => {
    const parsed = replyRuleContent.parse({ ...base, publicReplies: ['hi'] })
    expect(parsed.watermark).toBe(true)
    expect(replyRuleContent.safeParse({ ...base, publicReplies: ['a'.repeat(263)] }).success).toBe(false)
    expect(replyRuleContent.safeParse({ ...base, publicReplies: ['a'.repeat(263)], watermark: false }).success).toBe(true)
  })
})
