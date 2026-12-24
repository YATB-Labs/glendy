// The auto-reply MCP tools over real JSON-RPC on a fresh local Worker (port 3147, VERIFY_PORT to change), with billing on
// and the comment-auto-reply flag decided per user by a local PostHog /flags stand-in (COMMENT_AUTO_REPLY_ENABLED=false):
// user 1 has the flag, user 2 doesn't. User 2's tools/list has no auto-reply tool and calling one is `Unknown tool`;
// user 1 lists and calls them. Then the watermark rule through MCP: a free brand and one with only the monthly plan
// can't turn it off (plan_required), one with the add-on can, and an ended subscription can't again. Exits non-zero at the first failed check.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { gunzipSync } from 'node:zlib'
import { d1Rows } from './verify-harness.ts'
import { installFakeDevVarsForVerify } from './verify-fake-dev-vars.ts'
import { startMcpWorker } from './verify-mcp-worker.ts'

const REPLY_TOOLS = [
  'get_auto_replies',
  'list_auto_reply_activity',
  'list_auto_reply_posts',
  'get_auto_reply_rule',
  'create_auto_reply_rule',
  'update_auto_reply_rule',
  'set_auto_reply_rule_status',
  'delete_auto_reply_rule',
  'get_public_reply',
  'update_public_reply',
  'delete_public_reply',
]
let checks = 0
const expect = (ok: boolean, what: string, detail?: unknown) => {
  if (!ok) throw new Error(`FAIL ${what}${detail === undefined ? '' : `: ${JSON.stringify(detail).slice(0, 400)}`}`)
  checks++
  console.log(`✓ ${what}`)
}

// posthog-node asks /flags for each user; only vr_u1 has comment-auto-reply. Everything else it sends is accepted.
const flagAsks: string[] = []
const posthog = createServer((req, res) => {
  const chunks: Buffer[] = []
  req.on('data', (c: Buffer) => chunks.push(c))
  req.on('end', () => {
    const body = Buffer.concat(chunks)
    const raw = (body[0] === 0x1f && body[1] === 0x8b ? gunzipSync(body) : body).toString('utf8')
    if (!req.url?.startsWith('/flags')) return res.writeHead(200, { 'content-type': 'application/json' }).end('{}')
    const distinct = String((JSON.parse(raw || '{}') as { distinct_id?: string }).distinct_id)
    flagAsks.push(distinct)
    const enabled = distinct === 'vr_u1'
    const flag = { key: 'comment-auto-reply', enabled, variant: null, reason: { code: 'condition_match', description: 'verify' }, metadata: { id: 1, version: 1, payload: null } }
    res
      .writeHead(200, { 'content-type': 'application/json' })
      .end(JSON.stringify({ flags: { 'comment-auto-reply': flag }, featureFlags: { 'comment-auto-reply': enabled }, featureFlagPayloads: {}, errorsWhileComputingFlags: false }))
  })
})
await new Promise<void>((r) => posthog.listen(0, '127.0.0.1', r))
Object.assign(process.env, {
  BILLING_ENABLED: 'true',
  VITE_PUBLIC_POSTHOG_PROJECT_TOKEN: 'phc_local_flags_only',
  VITE_PUBLIC_POSTHOG_HOST: `http://127.0.0.1:${(posthog.address() as { port: number }).port}`,
})

// .dev.vars beats wrangler vars, so the flag goes off there: startMcpWorker keeps a fake .dev.vars it finds in place.
const PORT = process.env.VERIFY_PORT ?? '3147'
installFakeDevVarsForVerify(`http://localhost:${PORT}`)
const fakeVars = readFileSync('.dev.vars', 'utf8')
const flagOff = fakeVars.replace(/^COMMENT_AUTO_REPLY_ENABLED=.*$/m, 'COMMENT_AUTO_REPLY_ENABLED=false')
if (!flagOff.includes('COMMENT_AUTO_REPLY_ENABLED=false')) throw new Error('Could not turn COMMENT_AUTO_REPLY_ENABLED off in .dev.vars')
writeFileSync('.dev.vars', flagOff, { mode: 0o600 })

const w = await startMcpWorker(PORT, 'vr')
try {
  // vr_b1's Instagram account can answer comments; a rule on it to read and change.
  d1Rows(`INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES ('vr_ig1', 'instagram', '17841400000007777', 'fake.vr.studio')`)
  d1Rows(`INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at)
    VALUES ('vr_c1', 'vr_b1', 'vr_ig1', 'instagram', 'active', 'instagram_basic instagram_manage_comments instagram_manage_messages', 'vr_u1', 0)`)

  const listed = async (user: 1 | 2) => ((await w.rpc(user, 'tools/list')).result?.tools as { name: string }[]).map((t) => t.name)
  const without = await listed(2)
  expect(without.includes('list_brands') && !REPLY_TOOLS.some((n) => without.includes(n)), `flag off (user 2): tools/list has none of the ${REPLY_TOOLS.length} auto-reply tools (${without.length} tools)`)
  const hidden = await w.rpc(2, 'tools/call', { name: 'get_auto_replies', arguments: {} })
  expect(hidden.error?.code === -32602 && hidden.error.message === 'Unknown tool: get_auto_replies', 'flag off: calling get_auto_replies is JSON-RPC -32602 Unknown tool, like a tool that does not exist', hidden)
  const missing = await w.rpc(2, 'tools/call', { name: 'no_such_tool', arguments: {} })
  expect(missing.error?.message === 'Unknown tool: no_such_tool', 'the same answer a nonexistent tool gets', missing)
  expect(d1Rows(`select count(*) as n from agent_call_free_weekly_usage where user_id = 'vr_u2'`)[0].n === 0, 'flag off: the hidden call is not metered')

  const withFlag = await listed(1)
  expect(REPLY_TOOLS.every((n) => withFlag.includes(n)), `flag on (user 1): tools/list has every auto-reply tool (${withFlag.length} tools)`, withFlag)
  expect(flagAsks.includes('vr_u1') && flagAsks.includes('vr_u2'), 'the flag was decided per user by PostHog /flags', flagAsks)

  const overview = await w.call('get_auto_replies', { brandId: 'vr_b1' })
  const account = (overview.accounts as { connectionId: string; replies: string }[])[0]
  expect(overview.ok === true && overview.canRemoveWatermark === false && account?.connectionId === 'vr_c1', 'get_auto_replies: the account, and a free brand cannot remove the watermark', overview)

  const rule = { trigger: 'keywords', keywords: ['link'], publicReplies: ['Thanks!'], dmText: 'Here it is', linkUrl: 'https://glendy.ai/x' }
  const refused = await w.call('create_auto_reply_rule', { brandId: 'vr_b1', connectionId: 'vr_c1', rule: { target: 'all_posts', ...rule, watermark: false } })
  expect(refused.isError && refused.error === 'plan_required', 'create_auto_reply_rule with watermark false on a free brand: plan_required', refused)
  const created = await w.call('create_auto_reply_rule', { brandId: 'vr_b1', connectionId: 'vr_c1', rule: { target: 'all_posts', ...rule } })
  expect(created.ok === true && typeof created.id === 'string', 'create_auto_reply_rule without watermark: created', created)
  const ruleId = String(created.id)
  const got = await w.call('get_auto_reply_rule', { ruleId })
  expect((got.rule as { watermark: boolean }).watermark === true, 'get_auto_reply_rule: the watermark defaults on', got)

  const off = { ruleId, rule: { ...rule, watermark: false } }
  expect((await w.call('update_auto_reply_rule', off)).error === 'plan_required', 'update_auto_reply_rule watermark false, free brand: plan_required')
  const week = Date.now() + 7 * 86_400_000
  d1Rows(`INSERT INTO agent_call_subscription (stripe_subscription_id, brand_id, user_id, stripe_customer_id, status, quantity, auto_reply_addon, current_period_start, current_period_end, stripe_synced_at)
    VALUES ('sub_vr', 'vr_b1', 'vr_u1', 'cus_vr', 'active', 1, 0, ${Date.now()}, ${week}, ${Date.now()})`)
  expect((await w.call('update_auto_reply_rule', off)).error === 'plan_required', 'the monthly plan alone: still plan_required')
  d1Rows(`UPDATE agent_call_subscription SET auto_reply_addon = 1 WHERE stripe_subscription_id = 'sub_vr'`)
  expect((await w.call('get_auto_replies', { brandId: 'vr_b1' })).canRemoveWatermark === true, 'with the add-on, get_auto_replies says the brand can remove the watermark')
  expect((await w.call('update_auto_reply_rule', off)).ok === true, 'update_auto_reply_rule watermark false with the add-on: ok')
  expect(d1Rows(`select watermark from reply_rule where id = '${ruleId}'`)[0].watermark === 0, 'D1 stores the rule with the watermark off')
  d1Rows(`UPDATE agent_call_subscription SET status = 'canceled' WHERE stripe_subscription_id = 'sub_vr'`)
  expect((await w.call('update_auto_reply_rule', off)).error === 'plan_required', 'the plan lapses: turning it off is plan_required again')

  const paused = await w.call('set_auto_reply_rule_status', { ruleId, status: 'paused' })
  expect(paused.ok === true && d1Rows(`select status from reply_rule where id = '${ruleId}'`)[0].status === 'paused', 'set_auto_reply_rule_status pauses the rule', paused)
  const activity = await w.call('list_auto_reply_activity', { brandId: 'vr_b1' })
  expect(activity.ok === true && Array.isArray(activity.events), 'list_auto_reply_activity answers', activity)
  expect((await w.call('delete_auto_reply_rule', { ruleId })).ok === true && d1Rows(`select count(*) as n from reply_rule where id = '${ruleId}'`)[0].n === 0, 'delete_auto_reply_rule deletes it')

  // Many all_posts rules on one account.
  const allPosts = (keywords: string[]) => ({ brandId: 'vr_b1', connectionId: 'vr_c1', rule: { target: 'all_posts', ...rule, keywords } })
  const link = await w.call('create_auto_reply_rule', allPosts(['link']))
  const guide = await w.call('create_auto_reply_rule', allPosts(['guide']))
  expect(link.ok === true && guide.ok === true, 'create_auto_reply_rule: two all_posts rules with different keywords', [link, guide])
  const both = (await w.call('get_auto_replies', { brandId: 'vr_b1' })).accounts as { rules: { id: string }[] }[]
  expect(JSON.stringify(both[0].rules.map((r) => r.id)) === JSON.stringify([link.id, guide.id]), 'get_auto_replies lists both, oldest first', both)
  const clash = await w.call('create_auto_reply_rule', allPosts(['Guide']))
  expect(clash.isError === true && clash.error === 'keyword_taken' && clash.keyword === 'guide', 'a shared keyword: keyword_taken, naming it', clash)
  const overlap = await w.call('update_auto_reply_rule', { ruleId: String(guide.id), rule: { ...rule, keywords: ['link'] } })
  expect(overlap.error === 'keyword_taken' && overlap.keyword === 'link', 'update_auto_reply_rule into an overlap: keyword_taken', overlap)
  expect((await w.call('update_auto_reply_rule', { ruleId: String(guide.id), rule: { ...rule, keywords: ['recipe'] } })).ok === true, 'update_auto_reply_rule changes one of them')
  const many = await w.call('create_auto_reply_rule', allPosts(Array.from({ length: 60 }, (_, i) => `word${i}`)))
  expect(many.ok === true && (await w.call('delete_auto_reply_rule', { ruleId: String(many.id) })).ok === true, 'create_auto_reply_rule takes 60 keywords in one rule', many)
  expect((await w.call('delete_auto_reply_rule', { ruleId: String(link.id) })).ok === true, 'delete_auto_reply_rule deletes one of them')
  expect(
    JSON.stringify(d1Rows(`select id, keywords from reply_rule where connection_id = 'vr_c1'`)) === JSON.stringify([{ id: guide.id, keywords: '["recipe"]' }]),
    'D1 keeps the other, with its new keyword',
  )
  // The next post, and excluded words.
  const nextPost = { brandId: 'vr_b1', connectionId: 'vr_c1', rule: { target: 'next_post', ...rule, keywords: ['menu'], excludeKeywords: ['Refund'] } }
  const noView = await w.call('create_auto_reply_rule', nextPost)
  expect(noView.isError === true && noView.error === 'view_off', 'create_auto_reply_rule next_post without View posts: view_off', noView)
  d1Rows(`UPDATE social_connection SET scopes = scopes || ' instagram_manage_insights' WHERE id = 'vr_c1'`)
  const next = await w.call('create_auto_reply_rule', nextPost)
  expect(next.ok === true, 'create_auto_reply_rule next_post with View posts', next)
  const nextRule = (await w.call('get_auto_reply_rule', { ruleId: String(next.id) })).rule as { target: string; excludeKeywords: string[] }
  expect(nextRule.target === 'next_post' && JSON.stringify(nextRule.excludeKeywords) === '["refund"]', 'get_auto_reply_rule: it waits for the next post, with its excluded word', nextRule)
  d1Rows(`INSERT INTO reply_event (id, brand_id, connection_id, rule_id, comment_id, media_id, commenter_id, comment_text, received_at, reply_state, reply_comment_id)
    VALUES ('vr_e1', 'vr_b1', 'vr_c1', '${String(guide.id)}', '1', '2', '3', 'link', ${Date.now()}, 'sent', '4')`)
  const listedEvents = (await w.call('list_auto_reply_activity', { brandId: 'vr_b1' })).events as { id: string; hasReply: boolean }[]
  expect(listedEvents[0]?.id === 'vr_e1' && listedEvents[0].hasReply === true, 'list_auto_reply_activity says a reply is up', listedEvents)
  for (const [name, args] of [['get_public_reply', {}], ['update_public_reply', { text: 'Hi' }], ['delete_public_reply', {}]] as const) {
    const off = await w.call(name, { eventId: 'vr_e1', ...args })
    expect(off.isError === true && off.error === 'replies_off', `${name} without a token: replies_off`, off)
    expect((await w.call(name, { eventId: 'nope', ...args })).error === 'not_found', `${name} on an unknown event: not_found`)
  }
  console.log(`PASS: verify-mcp-replies (${checks} checks)`)
} catch (error) {
  console.error(w.log().split('\n').slice(-30).join('\n'))
  throw error
} finally {
  w.stop()
  posthog.close()
  // A fake .dev.vars that was already here before the run gets its flag back.
  if (existsSync('.dev.vars') && readFileSync('.dev.vars', 'utf8') === flagOff) writeFileSync('.dev.vars', fakeVars, { mode: 0o600 })
}
