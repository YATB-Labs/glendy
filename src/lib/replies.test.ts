import { describe, expect, it } from 'vitest'
import { matchComment, replyRuleContent, savedKeywords, selectReplyRule } from './replies'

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
