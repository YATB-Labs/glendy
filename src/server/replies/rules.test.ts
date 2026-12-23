import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { migratedDrizzle } from '#/server/db/test-db'

const harness = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof migratedDrizzle> }))
vi.mock('#/server/db/client', () => ({
  get db() {
    return harness.current.db
  },
}))

const { createReplyRule, deleteReplyRule, getReplyRule, listReplyPosts, setReplyRuleStatus, updateReplyRule } = await import('./rules')
const { getRepliesOverview } = await import('./overview')

const dana = { userId: 'u1' }
const eve = { userId: 'u2' }
const REPLIES = 'instagram_basic instagram_manage_insights instagram_manage_comments instagram_manage_messages'
const content = { trigger: 'keywords' as const, keywords: ['Link', 'link', 'Recipe'], publicReplies: ['Sent!'] }
const rows = (sql: string) => harness.current.sqlite.prepare(sql).all()

beforeEach(() => {
  Object.assign(env, { COMMENT_AUTO_REPLY_ENABLED: 'true', BILLING_ENABLED: 'false' })
  harness.current = migratedDrizzle()
  harness.current.sqlite.exec(`
    INSERT INTO user (id, name, email) VALUES ('u1', 'Dana', 'd@x.co'), ('u2', 'Eve', 'e@x.co');
    INSERT INTO brand (id, owner_user_id, name) VALUES ('b1', 'u1', 'Dana'), ('b2', 'u2', 'Eve');
    INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES
      ('a1', 'instagram', '17841400000000001', 'dana.studio'), ('a2', 'instagram', '17841400000000002', 'dana.makes');
    INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at) VALUES
      ('c1', 'b1', 'a1', 'instagram', 'active', '${REPLIES}', 'u1', 0),
      ('c2', 'b2', 'a1', 'instagram', 'active', 'instagram_basic instagram_manage_insights', 'u2', 0);
    INSERT INTO post (id, platform, social_account_id, platform_post_id, permalink, media_type, caption, posted_at) VALUES
      ('p1', 'instagram', 'a1', '17900000000000001', 'https://www.instagram.com/p/a/', 'video', 'Week in the Bay', 2000),
      ('p2', 'instagram', 'a1', '17900000000000002', 'https://www.instagram.com/p/b/', 'image', 'Pasta', 1000),
      ('p3', 'instagram', 'a2', '17900000000000003', 'https://www.instagram.com/p/c/', 'image', 'Not yours', 1000);
  `)
})

const create = (rule: Record<string, unknown>, actor = dana, connectionId = 'c1', brandId = 'b1') =>
  createReplyRule(actor, { brandId, connectionId, rule: { ...content, ...rule } as never })

describe('createReplyRule', () => {
  it('saves a rule on, with its keywords normalized once', async () => {
    const result = await create({ target: 'all_posts' })
    expect(result.ok).toBe(true)
    expect(rows(`SELECT target, media_id AS media, keywords, public_replies AS replies, status FROM reply_rule`)).toEqual([
      { target: 'all_posts', media: null, keywords: '["link","recipe"]', replies: '["Sent!"]', status: 'active' },
    ])
  })

  it('keeps one rule per keyword, so a double submit makes one', async () => {
    expect((await create({ target: 'all_posts' })).ok).toBe(true)
    expect(await create({ target: 'all_posts' })).toEqual({ ok: false, error: 'keyword_taken', keyword: 'link' })
    expect((await create({ target: 'post', mediaId: '17900000000000001' })).ok).toBe(true)
    expect(await create({ target: 'post', mediaId: '17900000000000001' })).toEqual({ ok: false, error: 'keyword_taken', keyword: 'link' })
  })

  it("refuses a post that isn't the account's, a connection without both reply permissions, and another brand", async () => {
    expect(await create({ target: 'post', mediaId: '17999999999999999' })).toEqual({ ok: false, error: 'not_found' })
    expect(await create({ target: 'post', mediaId: '17900000000000003' })).toEqual({ ok: false, error: 'not_found' })
    expect(await create({ target: 'all_posts' }, eve, 'c2', 'b2')).toEqual({ ok: false, error: 'replies_off' })
    expect(await create({ target: 'all_posts' }, eve, 'c1', 'b2')).toEqual({ ok: false, error: 'not_found' })
    expect(await create({ target: 'all_posts' }, eve, 'c1', 'b1')).toEqual({ ok: false, error: 'not_found' })
  })

  it('picks one post only through "View posts"', async () => {
    harness.current.sqlite.exec(`UPDATE social_connection SET scopes = 'instagram_basic instagram_manage_comments instagram_manage_messages' WHERE id = 'c1'`)
    expect(await create({ target: 'post', mediaId: '17900000000000001' })).toEqual({ ok: false, error: 'not_found' })
    expect((await create({ target: 'all_posts' })).ok).toBe(true)
  })

  it('makes every operation not found while the flag is off, or once the connection is disconnected', async () => {
    const created = await create({ target: 'all_posts' })
    if (!created.ok) throw new Error(created.error)
    const ruleId = created.id
    for (const flag of ['false', 'true']) {
      if (flag === 'true') harness.current.sqlite.exec(`UPDATE social_connection SET status = 'disconnected' WHERE id = 'c1'`)
      Object.assign(env, { COMMENT_AUTO_REPLY_ENABLED: flag })
      const notFound = { ok: false, error: 'not_found' }
      expect(await create({ target: 'all_posts' })).toEqual(notFound)
      expect(await updateReplyRule(dana, { ruleId, rule: content })).toEqual(notFound)
      expect(await setReplyRuleStatus(dana, { ruleId, status: 'paused' })).toEqual(notFound)
      expect(await deleteReplyRule(dana, { ruleId })).toEqual(notFound)
      expect(await getReplyRule(dana, { ruleId })).toEqual(notFound)
      expect(await listReplyPosts(dana, { brandId: 'b1', connectionId: 'c1' })).toEqual(notFound)
    }
  })

  it('takes many rules for one post, and refuses a shared keyword or a second Any comment rule there', async () => {
    const onPost = (rule: Record<string, unknown>, mediaId = '17900000000000001') => create({ target: 'post', mediaId, ...rule })
    const link = await onPost({ keywords: ['link'] })
    expect((await onPost({ keywords: ['recipe'] })).ok).toBe(true)
    expect((await onPost({ trigger: 'any_comment' })).ok).toBe(true)
    expect(await onPost({ keywords: ['menu', 'recipe'] })).toEqual({ ok: false, error: 'keyword_taken', keyword: 'recipe' })
    expect(await onPost({ trigger: 'any_comment' })).toEqual({ ok: false, error: 'post_taken' })
    if (!link.ok) throw new Error(link.error)
    expect(await updateReplyRule(dana, { ruleId: link.id, rule: { ...content, keywords: ['recipe'] } })).toEqual({ ok: false, error: 'keyword_taken', keyword: 'recipe' })
    expect(await updateReplyRule(dana, { ruleId: link.id, rule: { ...content, trigger: 'any_comment' } })).toEqual({ ok: false, error: 'post_taken' })
    // Another post, and all posts, keep their own keywords.
    expect((await onPost({ keywords: ['recipe'] }, '17900000000000002')).ok).toBe(true)
    expect((await create({ target: 'all_posts', keywords: ['recipe'] })).ok).toBe(true)
  })
})

describe('many all-posts rules', () => {
  const idOf = async (rule: Record<string, unknown>) => {
    const result = await create({ target: 'all_posts', ...rule })
    if (!result.ok) throw new Error(result.error)
    return result.id
  }

  it('takes a rule per set of keywords, and refuses one that shares a keyword, a paused rule included', async () => {
    const first = await idOf({ keywords: ['link'] })
    const second = await idOf({ keywords: ['recipe', 'Café'] })
    expect(await create({ target: 'all_posts', keywords: ['cafe'] })).toEqual({ ok: false, error: 'keyword_taken', keyword: 'cafe' })
    await setReplyRuleStatus(dana, { ruleId: first, status: 'paused' })
    expect(await create({ target: 'all_posts', keywords: ['guide', 'LINK'] })).toEqual({ ok: false, error: 'keyword_taken', keyword: 'link' })
    expect(await updateReplyRule(dana, { ruleId: second, rule: { ...content, keywords: ['Link'] } })).toEqual({ ok: false, error: 'keyword_taken', keyword: 'link' })
    // Its own keywords are no clash, and a rule for one post overrides on purpose.
    expect(await updateReplyRule(dana, { ruleId: second, rule: { ...content, keywords: ['recipe'] } })).toEqual({ ok: true })
    expect((await create({ target: 'post', mediaId: '17900000000000001', keywords: ['link'] })).ok).toBe(true)
  })

  it('keeps one Any comment rule, on create and on update', async () => {
    const keyword = await idOf({ keywords: ['link'] })
    await idOf({ trigger: 'any_comment' })
    expect(await create({ target: 'all_posts', trigger: 'any_comment' })).toEqual({ ok: false, error: 'all_posts_taken' })
    expect(await updateReplyRule(dana, { ruleId: keyword, rule: { ...content, trigger: 'any_comment' } })).toEqual({ ok: false, error: 'all_posts_taken' })
    expect((await create({ target: 'all_posts', keywords: ['recipe'] })).ok).toBe(true)
  })

  it('lets one of two concurrent saves take a keyword', async () => {
    const saves = await Promise.all([create({ target: 'all_posts', keywords: ['guide'] }), create({ target: 'all_posts', keywords: ['Guide', 'menu'] })])
    expect(saves.filter((s) => s.ok)).toHaveLength(1)
    expect(saves).toContainEqual({ ok: false, error: 'keyword_taken', keyword: 'guide' })
    expect(rows('SELECT id FROM reply_rule')).toHaveLength(1)
  })

  it('has no cap on rules, keywords or public replies', async () => {
    const values = Array.from({ length: 200 }, (_, i) => `('r${i}', 'b1', 'c1', 'all_posts', 'keywords', '["k${i}"]', 'active', 'u1')`)
    harness.current.sqlite.exec(`INSERT INTO reply_rule (id, brand_id, connection_id, target, trigger, keywords, status, created_by_user_id) VALUES ${values.join(',')}`)
    const keywords = Array.from({ length: 200 }, (_, i) => `word${i}`)
    const publicReplies = Array.from({ length: 10 }, (_, i) => `Reply ${i}`)
    const id = await idOf({ keywords, publicReplies })
    expect(await getReplyRule(dana, { ruleId: id })).toMatchObject({ ok: true, rule: { keywords, publicReplies } })
    expect(await create({ target: 'all_posts', keywords: ['k150'] })).toEqual({ ok: false, error: 'keyword_taken', keyword: 'k150' })
  })

  it('lists post rules, then keyword rules oldest first, then Any comment', async () => {
    const any = await idOf({ trigger: 'any_comment' })
    const link = await idOf({ keywords: ['link'] })
    harness.current.sqlite.exec(`UPDATE reply_rule SET created_at = created_at - 1000 WHERE id = '${link}'`)
    const recipe = await idOf({ keywords: ['recipe'] })
    const post = await create({ target: 'post', mediaId: '17900000000000001' })
    const overview = await getRepliesOverview(dana, {})
    expect(overview.ok && overview.accounts[0].rules.map((r) => r.id)).toEqual([post.ok && post.id, link, recipe, any])
  })
})

describe('one brand per account', () => {
  it("refuses a second brand's active rule on the same account, until the first pauses or disconnects", async () => {
    harness.current.sqlite.exec(`UPDATE social_connection SET scopes = '${REPLIES}' WHERE id = 'c2'`)
    expect((await create({ target: 'all_posts' })).ok).toBe(true)
    expect(await create({ target: 'all_posts' }, eve, 'c2', 'b2')).toEqual({ ok: false, error: 'account_taken' })
    harness.current.sqlite.exec(`UPDATE reply_rule SET status = 'paused'`)
    const second = await create({ target: 'all_posts' }, eve, 'c2', 'b2')
    expect(second.ok).toBe(true)
    const [{ id }] = rows(`SELECT id FROM reply_rule WHERE brand_id = 'b1'`) as { id: string }[]
    expect(await setReplyRuleStatus(dana, { ruleId: id, status: 'active' })).toEqual({ ok: false, error: 'account_taken' })
    harness.current.sqlite.exec(`UPDATE social_connection SET status = 'disconnected' WHERE id = 'c2'`)
    expect(await setReplyRuleStatus(dana, { ruleId: id, status: 'active' })).toEqual({ ok: true })
  })
})

describe('a rule with a private message', () => {
  it('saves a message-only rule, and drops a link once its message is gone', async () => {
    const created = await create({ target: 'all_posts', publicReplies: [], dmText: 'Here you go', linkUrl: 'https://glendy.ai/r' })
    if (!created.ok) throw new Error(created.error)
    expect(await getReplyRule(dana, { ruleId: created.id })).toMatchObject({ ok: true, rule: { publicReplies: [], dmText: 'Here you go', linkUrl: 'https://glendy.ai/r' } })
    await expect(updateReplyRule(dana, { ruleId: created.id, rule: { ...content, dmText: null, linkUrl: 'https://glendy.ai/r' } })).rejects.toThrow()
    expect(await updateReplyRule(dana, { ruleId: created.id, rule: { ...content, dmText: null, linkUrl: null } })).toEqual({ ok: true })
    expect(rows(`SELECT dm_text AS dm, link_url AS link FROM reply_rule`)).toEqual([{ dm: null, link: null }])
  })
})

describe('Ask first', () => {
  const askFirst = {
    dmMode: 'button',
    dmText: 'Want the recipe?',
    dmButtonLabel: 'Send it',
    linkUrl: 'https://glendy.ai/recipe',
    linkDmText: 'Here you go!',
    linkButtonLabel: 'Open recipe',
  }
  const saved = () =>
    rows(`SELECT dm_mode AS mode, dm_text AS dm, dm_button_label AS button, link_url AS link, link_dm_text AS linkText, link_button_label AS linkButton FROM reply_rule`)

  it('saves the whole conversation, reads it back for the editor, and drops its parts when the rule sends the link right away', async () => {
    const created = await create({ target: 'all_posts', ...askFirst })
    if (!created.ok) throw new Error(created.error)
    expect(saved()).toEqual([
      { mode: 'button', dm: 'Want the recipe?', button: 'Send it', link: 'https://glendy.ai/recipe', linkText: 'Here you go!', linkButton: 'Open recipe' },
    ])
    expect(await getReplyRule(dana, { ruleId: created.id })).toMatchObject({ ok: true, rule: { dmMode: 'button', dmButtonLabel: 'Send it', linkButtonLabel: 'Open recipe' } })
    await updateReplyRule(dana, { ruleId: created.id, rule: { ...content, ...askFirst, dmMode: 'text' } as never })
    expect(saved()).toEqual([{ mode: 'text', dm: 'Want the recipe?', button: null, link: 'https://glendy.ai/recipe', linkText: null, linkButton: null }])
  })
})

describe('a rule for a post the brand published', () => {
  it('takes a post published there through glendy, without "View posts" and before it is imported', async () => {
    harness.current.sqlite.exec(`
      UPDATE social_connection SET scopes = 'instagram_basic instagram_content_publish instagram_manage_comments instagram_manage_messages' WHERE id = 'c1';
      INSERT INTO publish_job (id, brand_id, social_account_id, platform, created_by_user_id, caption, settings, status, platform_post_id) VALUES
        ('j1', 'b1', 'a1', 'instagram', 'u1', '', '{}', 'published', '17900000000000009'),
        ('j2', 'b1', 'a1', 'instagram', 'u1', '', '{}', 'failed', '17900000000000010');
    `)
    expect(await create({ target: 'post', mediaId: '17900000000000009' })).toMatchObject({ ok: true })
    expect(await create({ target: 'post', mediaId: '17900000000000010' })).toEqual({ ok: false, error: 'not_found' })
    // Only the brand's own job, to this account.
    harness.current.sqlite.exec(`
      INSERT INTO publish_job (id, brand_id, social_account_id, platform, created_by_user_id, caption, settings, status, platform_post_id) VALUES
        ('j3', 'b2', 'a1', 'instagram', 'u2', '', '{}', 'published', '17900000000000011'),
        ('j4', 'b1', 'a2', 'instagram', 'u1', '', '{}', 'published', '17900000000000012');
    `)
    expect(await create({ target: 'post', mediaId: '17900000000000011' })).toEqual({ ok: false, error: 'not_found' })
    expect(await create({ target: 'post', mediaId: '17900000000000012' })).toEqual({ ok: false, error: 'not_found' })
    // An imported post still needs "View posts".
    expect(await create({ target: 'post', mediaId: '17900000000000001' })).toEqual({ ok: false, error: 'not_found' })
  })
})

describe('changing a rule', () => {
  it('edits, pauses, resumes and deletes, for the owner only', async () => {
    const created = await create({ target: 'all_posts' })
    if (!created.ok) throw new Error(created.error)
    const ruleId = created.id
    expect(await updateReplyRule(eve, { ruleId, rule: { ...content, trigger: 'any_comment' } })).toEqual({ ok: false, error: 'not_found' })
    expect(await updateReplyRule(dana, { ruleId, rule: { trigger: 'any_comment', keywords: ['x'], publicReplies: ['A', 'B'] } })).toEqual({ ok: true })
    expect(await getReplyRule(dana, { ruleId })).toMatchObject({ ok: true, rule: { trigger: 'any_comment', keywords: [], publicReplies: ['A', 'B'] } })
    expect(await updateReplyRule(dana, { ruleId, rule: { ...content, excludeKeywords: ['Refund', 'refund'] } })).toEqual({ ok: true })
    expect(await getReplyRule(dana, { ruleId })).toMatchObject({ ok: true, rule: { excludeKeywords: ['refund'] } })
    expect(await setReplyRuleStatus(dana, { ruleId, status: 'paused' })).toEqual({ ok: true })
    expect(await setReplyRuleStatus(dana, { ruleId, status: 'paused' })).toEqual({ ok: true })
    harness.current.sqlite.exec(`UPDATE social_connection SET status = 'needs_reauth' WHERE id = 'c1'`)
    expect(await setReplyRuleStatus(dana, { ruleId, status: 'active' })).toEqual({ ok: false, error: 'replies_off' })
    harness.current.sqlite.exec(`UPDATE social_connection SET status = 'active' WHERE id = 'c1'`)
    expect(await setReplyRuleStatus(dana, { ruleId, status: 'active' })).toEqual({ ok: true })
    expect(await deleteReplyRule(eve, { ruleId })).toEqual({ ok: false, error: 'not_found' })
    expect(await deleteReplyRule(dana, { ruleId })).toEqual({ ok: true })
    expect(rows(`SELECT count(*) AS n FROM reply_rule`)).toEqual([{ n: 0 }])
  })
})

describe('reading rules and posts', () => {
  it('lists posts to pick only through a connection with View posts, newest first, a page at a time', async () => {
    const result = await listReplyPosts(dana, { brandId: 'b1', connectionId: 'c1' })
    expect(result.ok && result.posts.map((p) => p.mediaId)).toEqual(['17900000000000001', '17900000000000002'])
    const many = Array.from({ length: 30 }, (_, i) => `('q${i}', 'instagram', 'a1', '18${i}', 'https://www.instagram.com/p/q${i}/', 'image', 'Q${i}', ${10_000 + i})`)
    harness.current.sqlite.exec(`INSERT INTO post (id, platform, social_account_id, platform_post_id, permalink, media_type, caption, posted_at) VALUES ${many.join(',')}`)
    const first = await listReplyPosts(dana, { brandId: 'b1', connectionId: 'c1' })
    if (!first.ok || !first.next) throw new Error('expected a second page')
    const second = await listReplyPosts(dana, { brandId: 'b1', connectionId: 'c1', cursor: first.next })
    expect([first.posts.length, second.ok && second.posts.length, second.ok && second.next]).toEqual([24, 8, null])
    await expect(listReplyPosts(dana, { brandId: 'b1', connectionId: 'c1', cursor: 'abc:def' })).rejects.toThrow()
    harness.current.sqlite.exec(`UPDATE social_connection SET scopes = 'instagram_basic instagram_manage_comments instagram_manage_messages' WHERE id = 'c1'`)
    const blind = await listReplyPosts(dana, { brandId: 'b1', connectionId: 'c1' })
    expect(blind.ok && blind.posts).toEqual([])
  })

  it("shows each account's rules on /replies with the post they answer, its caption only through View posts", async () => {
    await create({ target: 'post', mediaId: '17900000000000002' })
    const captions = async () => {
      const overview = await getRepliesOverview(dana, {})
      return overview.ok && overview.accounts[0].rules.map((r) => [r.target, r.caption, r.hasCover])
    }
    expect(await captions()).toEqual([['post', 'Pasta', false]])
    harness.current.sqlite.exec(`UPDATE social_connection SET scopes = 'instagram_basic instagram_manage_comments instagram_manage_messages' WHERE id = 'c1'`)
    expect(await captions()).toEqual([['post', null, false]])
  })
})

describe('the watermark', () => {
  const plan = (status: string, periodEnd: number) =>
    harness.current.sqlite.exec(`INSERT INTO agent_call_subscription (stripe_subscription_id, brand_id, user_id, stripe_customer_id, status, current_period_end, stripe_synced_at)
      VALUES ('sub_1', 'b1', 'u1', 'cus_1', '${status}', ${periodEnd}, 0)`)
  const watermarks = () => rows(`SELECT watermark FROM reply_rule`)
  const canRemove = async () => {
    const overview = await getRepliesOverview(dana, {})
    return overview.ok && overview.canRemoveWatermark
  }

  it('is on by default, and anyone may turn it off while billing is off', async () => {
    const created = await create({ target: 'all_posts' })
    if (!created.ok) throw new Error(created.error)
    expect(await getReplyRule(dana, { ruleId: created.id })).toMatchObject({ ok: true, rule: { watermark: true } })
    expect(await canRemove()).toBe(true)
    expect(await updateReplyRule(dana, { ruleId: created.id, rule: { ...content, watermark: false } })).toEqual({ ok: true })
    expect(watermarks()).toEqual([{ watermark: 0 }])
  })

  it('needs the auto-reply add-on on an entitled plan to turn it off while billing is on', async () => {
    Object.assign(env, { BILLING_ENABLED: 'true', STRIPE_AUTO_REPLY_ADDON_PRICE_ID: 'price_addon' })
    expect(await canRemove()).toBe(false)
    expect(await create({ target: 'all_posts', watermark: false })).toEqual({ ok: false, error: 'plan_required' })
    const created = await create({ target: 'all_posts' })
    if (!created.ok) throw new Error(created.error)
    expect(await updateReplyRule(dana, { ruleId: created.id, rule: { ...content, watermark: false } })).toEqual({ ok: false, error: 'plan_required' })
    // The monthly plan alone isn't enough, and an add-on whose plan ended over 48 hours ago doesn't count.
    plan('active', Date.now() + 86_400_000)
    expect(await canRemove()).toBe(false)
    harness.current.sqlite.exec(`UPDATE agent_call_subscription SET auto_reply_addon = 1, current_period_end = ${Date.now() - 49 * 3_600_000}`)
    expect(await updateReplyRule(dana, { ruleId: created.id, rule: { ...content, watermark: false } })).toEqual({ ok: false, error: 'plan_required' })
    expect(watermarks()).toEqual([{ watermark: 1 }])
    harness.current.sqlite.exec(`UPDATE agent_call_subscription SET current_period_end = ${Date.now() + 86_400_000}`)
    expect(await canRemove()).toBe(true)
    expect(await updateReplyRule(dana, { ruleId: created.id, rule: { ...content, watermark: false } })).toEqual({ ok: true })
    expect(watermarks()).toEqual([{ watermark: 0 }])
    Object.assign(env, { STRIPE_AUTO_REPLY_ADDON_PRICE_ID: undefined })
    expect(await canRemove()).toBe(false)
  })
})
