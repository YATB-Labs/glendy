// Drives the public REST API with real curl calls, and its API keys in installed Chrome: making a key that shows once,
// what D1 keeps of it, a POST replayed by its Idempotency-Key, the limits and request ids, a member's key refused for
// billing, no YouTube anywhere, the docs page and the OpenAPI spec, and a revoked key.
// Usage: `npm run verify:api [-- <out-dir>]` starts its own `vite dev` on port 3198 (VERIFY_PORT) on a fresh state and the
// fake .dev.vars, with billing on. With an output dir it saves screenshots, a video of each browser, and
// every curl call with its answer (curl.md). Keys are blurred in the pictures and left out of the calls.
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { chromium, type Browser, type Page } from 'playwright-core'
import { installFakeDevVarsForVerify, restoreDevVarsAfterVerify } from './verify-fake-dev-vars.ts'
import { ACCOUNT, d1Rows, expectEqual, failureShot, hydrated, section, signUpAndOnboard, until } from './verify-harness.ts'
import { freshState } from './verify-state.ts'

const BASE = `http://localhost:${process.env.VERIFY_PORT ?? '3198'}`
const API = `${BASE}/api/v1`
const OUT = process.argv[2]
if (OUT) {
  mkdirSync(OUT, { recursive: true })
  process.env.VERIFY_SHOTS = OUT
}
if (await fetch(BASE).then(() => true, () => false)) throw new Error(`${BASE} already answers: pass a free VERIFY_PORT`)
process.env.VERIFY_STATE ??= freshState(Date.now())

let log = ''
let current: Page | undefined
const errors: string[] = []
const browsers = new Map<string, Page>()
const secrets: string[] = []
const transcript: string[] = []
const PHONE = { width: 390, height: 844 }

async function open(browser: Browser, name: string, viewport = { width: 1280, height: 800 }) {
  const page = await (await browser.newContext({ viewport, locale: 'en-US', ...(OUT && { recordVideo: { dir: `${OUT}/raw`, size: viewport } }) })).newPage()
  browsers.set(name, page)
  page.setDefaultTimeout(15_000)
  await page.addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => {
      const style = document.createElement('style')
      style.textContent = '[data-testid=api-key-secret]{filter:blur(6px)}'
      document.head.appendChild(style)
    })
  })
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && /hydrat|did not match/i.test(m.text()) && errors.push(m.text()))
  return page
}
const go = async (page: Page, path: string, ready = ACCOUNT) => {
  current = page
  await page.goto(BASE + path)
  await hydrated(page, ready)
}
/** What the window shows. A picture of the whole page would put a dialog over the wrong part of it. */
async function shots(page: Page, name: string, at?: string) {
  if (!OUT) return
  if (at) await page.locator(at).evaluate((el) => el.scrollIntoView({ block: 'center' }))
  // Long enough to follow in the video.
  await page.waitForTimeout(900)
  await page.screenshot({ path: `${OUT}/${name}.png` })
}
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth > innerWidth)

type Call = { body?: object; headers?: Record<string, string> }
/** Runs curl. The key goes in on stdin, so neither the process list nor the transcript has it. */
function curl(secret: string | null, method: string, path: string, { body, headers = {} }: Call = {}) {
  const args = ['-sS', '-i', '-X', method, `${API}${path}`, ...Object.entries({ ...(body && { 'Content-Type': 'application/json' }), ...headers }).flatMap(([name, value]) => ['-H', `${name}: ${value}`]), ...(body ? ['-d', JSON.stringify(body)] : [])]
  const raw = execFileSync('curl', ['--config', '-', ...args], { input: secret ? `header = "Authorization: Bearer ${secret}"` : '', encoding: 'utf8', maxBuffer: 1 << 26 }).replaceAll('\r', '')
  const end = raw.indexOf('\n\n')
  const [first, ...lines] = raw.slice(0, end).split('\n')
  const got = new Map(lines.map((line) => [line.slice(0, line.indexOf(':')).toLowerCase(), line.slice(line.indexOf(':') + 1).trim()] as const))
  const text = raw.slice(end + 2)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- a JSON body of any shape
  const json = (text.startsWith('{') ? JSON.parse(text) : null) as any
  const shown = args.slice(2).map((arg) => (/^[\w@%+=:,./-]+$/.test(arg) ? arg : `'${arg}'`)).join(' ')
  const kept = [...got].filter(([name]) => /^(content-type|x-request-id|ratelimit-|retry-after|idempotency-replayed|location|www-authenticate|access-control-allow-origin)/.test(name)).map(([name, value]) => `${name}: ${value}`)
  const pretty = json ? JSON.stringify(json, null, 2) : text
  transcript.push(['```', `$ curl -i ${shown}${secret ? ' -H "Authorization: Bearer $KEY"' : ''}`, first, ...kept, '', pretty.length > 1500 ? `${pretty.slice(0, 1500)}\n…` : pretty, '```'].join('\n'))
  return { status: Number(first.split(' ')[1]), headers: got, text, json }
}
const heading = (words: string) => transcript.push(`## ${words}`)
function refused(label: string, answer: ReturnType<typeof curl>, status: number, code: string) {
  expectEqual(label, `${answer.status} ${answer.headers.get('content-type')} ${answer.json?.code} ${answer.json?.status}`, `${status} application/problem+json ${code} ${status}`)
}

/** Makes a key on the MCP page with these scopes, and answers its secret. */
async function makeKey(page: Page, name: string, scopes: string[], picture?: string) {
  await go(page, '/mcp')
  await page.getByRole('button', { name: 'Create API key' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Name', { exact: true }).fill(name)
  for (const scope of ['Read', 'Write', 'Publish', 'Manage']) await dialog.getByRole('checkbox', { name: new RegExp(`^${scope}`) }).setChecked(scopes.includes(scope))
  if (picture) await shots(page, `${picture}-form`)
  await dialog.getByRole('button', { name: 'Create API key' }).click()
  const secret = await dialog.getByTestId('api-key-secret').innerText()
  secrets.push(secret)
  if (picture) await shots(page, `${picture}-shown-once`)
  await dialog.getByRole('button', { name: 'Done' }).click()
  await dialog.waitFor({ state: 'detached' })
  await keyRow(page, name).waitFor()
  return secret
}
const keyRow = (page: Page, name: string) => page.getByTestId('api-key-row').filter({ hasText: name })

installFakeDevVarsForVerify(BASE)
const server = spawn('npx', ['vite', 'dev', '--port', new URL(BASE).port, '--strictPort'], { stdio: ['ignore', 'pipe', 'pipe'], detached: true, env: { ...process.env, GLENDY_LOCAL_BINDINGS: '1', BILLING_ENABLED: 'true' as never } })
server.stdout.on('data', (d: Buffer) => (log += d.toString()))
server.stderr.on('data', (d: Buffer) => (log += d.toString()))
const chrome = await chromium.launch({ channel: 'chrome', headless: true })
try {
  await until('the local Worker', () => fetch(`${BASE}/login`).then((r) => (r.ok ? true : null), () => null), 90_000)
  const owner = (current = await open(chrome, 'owner'))
  await signUpAndOnboard(owner, BASE, () => log, 'Olive Owner')
  const member = (current = await open(chrome, 'member'))
  await signUpAndOnboard(member, BASE, () => log, 'Max Member')
  const idOf = (name: string) => String(d1Rows(`select user_id as id from profile where display_name = '${name}'`)[0].id)
  const [olive, max] = [idOf('Olive Owner'), idOf('Max Member')]
  const team = String(d1Rows(`select brand_id as id from brand_member where user_id = '${olive}'`)[0].id)
  d1Rows(`insert into brand_member (brand_id, user_id, role) values ('${team}', '${max}', 'member')`)
  await member.context().addCookies([{ name: 'glendy_active_brand', value: team, url: BASE }])
  // An Instagram account and a YouTube channel, each with a post and a scheduled one. One post goes to both.
  for (const sql of [
    `insert into social_account (id, platform, platform_account_id, handle) values ('ig', 'instagram', '1', 'olive.ig'), ('yt', 'youtube', '2', 'olive.tube')`,
    `insert into social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at) values ('cig', '${team}', 'ig', 'instagram', 'active', 'instagram_basic,instagram_content_publish', '${olive}', 0), ('cyt', '${team}', 'yt', 'youtube', 'active', 'https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/youtube.upload', '${olive}', 0)`,
    `insert into post (id, platform, social_account_id, platform_post_id, permalink, media_type, caption, title, posted_at) values ('pig', 'instagram', 'ig', '11', 'https://www.instagram.com/p/a/', 'video', 'My reel', null, 2000), ('pyt', 'youtube', 'yt', '12', 'https://www.youtube.com/watch?v=x', 'video', 'About', 'My film', 3000)`,
    `insert into account_sync (id, social_account_id, trigger, status, started_at) values ('sig', 'ig', 'refresh', 'complete', 1), ('syt', 'yt', 'refresh', 'complete', 1)`,
    `insert into publish_post (id, brand_id, source, caption, scheduled_at, created_by_user_id, created_at) values ('ppig', '${team}', 'upload', 'To Instagram', 4102444800000, '${olive}', 5), ('ppyt', '${team}', 'upload', 'To both', 4102444800000, '${olive}', 6)`,
    `insert into publish_job (id, post_id, brand_id, social_account_id, platform, created_by_user_id, caption, settings, status) values ('j1', 'ppig', '${team}', 'ig', 'instagram', '${olive}', '', '{}', 'scheduled'), ('j2', 'ppyt', '${team}', 'ig', 'instagram', '${olive}', '', '{}', 'scheduled'), ('j3', 'ppyt', '${team}', 'yt', 'youtube', '${olive}', '', '{}', 'scheduled')`,
  ]) d1Rows(sql)

  section('Make a key')
  await go(owner, '/mcp')
  await owner.getByText('No API keys yet').waitFor()
  await shots(owner, 'keys-empty', '#api-keys')
  const secret = await makeKey(owner, 'Automation', ['Read', 'Write', 'Publish', 'Manage'], 'key')
  expectEqual('it starts with glk_live_', /^glk_live_[\w-]{43}$/.test(secret), true)
  await shots(owner, 'keys-list', '#api-keys')
  const row = await keyRow(owner, 'Automation').innerText()
  expectEqual('the list shows its prefix, team, scopes and dates, not the key', [row.includes(`${secret.slice(0, 13)}…`), row.includes('Olive Owner'), row.includes('Read, Write, Publish, and Manage'), row.includes('Created '), row.includes('Never used'), row.includes(secret)].join(), 'true,true,true,true,true,false')
  await owner.reload()
  await hydrated(owner, ACCOUNT)
  expectEqual('nor does the page once it is closed', (await owner.content()).includes(secret), false)
  const [kept] = d1Rows(`select prefix, key_hash as hash, scopes from api_key`)
  expectEqual('D1 has its SHA-256 hash', kept.hash, createHash('sha256').update(secret).digest('hex'))
  expectEqual('and the key itself nowhere', JSON.stringify([d1Rows('select * from api_key'), d1Rows('select * from api_key_event')]).includes(secret), false)
  const phone = (current = await open(chrome, 'phone', PHONE))
  await phone.context().addCookies(await owner.context().cookies())
  await go(phone, '/mcp')
  await shots(phone, 'keys-list-390', '#api-keys')
  await phone.getByRole('button', { name: 'Create API key' }).click()
  await shots(phone, 'key-form-390')
  expectEqual('on a phone nothing scrolls sideways', await sideways(phone), false)

  section('Requests')
  heading('Read, with the limits and a request ID')
  const first = curl(secret, 'GET', '/brands', { headers: { 'X-Request-Id': 'verify-1' } })
  expectEqual('a key reads its team', `${first.status} ${first.json.data.length} ${first.json.data[0].id} ${first.json.data[0].role}`, `200 1 ${team} owner`)
  expectEqual('the request ID comes back', first.headers.get('x-request-id'), 'verify-1')
  expectEqual('with the rate limit', `${first.headers.get('ratelimit-limit')} ${Number(first.headers.get('ratelimit-remaining')) < 120} ${Number(first.headers.get('ratelimit-reset')) <= 60}`, '120 true true')
  expectEqual('one it makes up is a UUID', /^[\da-f-]{36}$/.test(curl(secret, 'GET', '/carousels').headers.get('x-request-id') ?? ''), true)
  expectEqual('no cookie is set', first.headers.has('set-cookie'), false)

  heading('Create, then retry with the same Idempotency-Key')
  const create = { body: { title: 'Made over HTTP' }, headers: { 'Idempotency-Key': 'verify-create-1' } }
  const made = curl(secret, 'POST', '/carousels', create)
  const id = String(made.json.carousel.id)
  expectEqual('a carousel is made', `${made.status} ${made.headers.get('location')}`, `201 /api/v1/carousels/${id}`)
  const usedBefore = Number(d1Rows(`select sum(call_count) as n from agent_call_free_weekly_usage where user_id = '${olive}'`)[0].n)
  const again = curl(secret, 'POST', '/carousels', create)
  expectEqual('a retry gets the same answer', `${again.status} ${again.text === made.text} ${again.headers.get('idempotency-replayed')}`, '201 true true')
  expectEqual('and makes nothing', d1Rows(`select count(*) as n from carousel where title = 'Made over HTTP'`)[0].n, 1)
  refused('the same key with another body is refused', curl(secret, 'POST', '/carousels', { ...create, body: { title: 'Another' } }), 422, 'idempotency_key_reused')
  const used = () => Number(d1Rows(`select sum(call_count) as n from agent_call_free_weekly_usage where user_id = '${olive}'`)[0].n)
  expectEqual('neither counts as a call', used(), usedBefore)
  curl(secret, 'GET', `/carousels/${id}`)
  expectEqual('a request that runs counts as one MCP call', used(), usedBefore + 1)

  heading('Errors')
  refused('a value that is wrong', curl(secret, 'GET', '/carousels?limit=0'), 400, 'invalid_request')
  refused('an unknown id', curl(secret, 'GET', '/carousels/nope'), 404, 'not_found')
  refused('no key', curl(null, 'GET', '/brands'), 401, 'unauthorized')
  const cookies = (await owner.context().cookies()).map((c) => `${c.name}=${c.value}`).join('; ')
  const byCookie = await fetch(`${API}/brands`, { headers: { cookie: cookies } })
  expectEqual('a signed-in browser’s cookies are not a key', byCookie.status, 401)
  const elsewhere = await fetch(`${API}/carousels/${id}`, { method: 'PATCH', headers: { origin: 'https://app.example', authorization: `Bearer ${secret}`, 'content-type': 'application/json' }, body: '{"ops":[]}' })
  expectEqual('another site can call it with a key, and never with cookies', `${elsewhere.status !== 403} ${elsewhere.headers.get('access-control-allow-origin')} ${elsewhere.headers.get('access-control-allow-credentials')}`, 'true * null')

  section('No YouTube')
  heading('No YouTube: the team has a channel, its videos, and a post that goes to it and to Instagram')
  const lists = [['/source-posts', 'pig'], [`/post-targets?carouselId=${id}`, 'ig'], ['/posts', 'ppig'], ['/post-syncs?syncIds=sig&syncIds=syt', 'sig']] as const
  for (const [path, its] of lists) {
    const list = curl(secret, 'GET', path)
    expectEqual(`${path.split('?')[0]} has the Instagram one and nothing of YouTube`, `${list.status} ${list.json.data.length} ${list.text.includes(`"${its}"`)} ${/youtu|olive\.tube|My film|"yt"|"pyt"|ppyt/i.test(list.text)}`, '200 1 true false')
  }
  refused('its post can’t be cancelled', curl(secret, 'DELETE', '/posts/ppyt'), 404, 'not_found')
  refused('nor moved', curl(secret, 'PATCH', '/posts/ppyt', { body: { scheduledAt: new Date(Date.now() + 86_400_000).toISOString() } }), 404, 'not_found')
  refused('its video can’t be converted', curl(secret, 'POST', '/conversions', { body: { postId: 'pyt' } }), 404, 'not_found')
  expectEqual('and nothing changed', d1Rows(`select status from publish_job where id = 'j3'`)[0].status, 'scheduled')

  section('Roles and scopes')
  const memberKey = await makeKey(member, 'Member key', ['Read', 'Write', 'Publish', 'Manage'])
  expectEqual('a member doesn’t see the owner’s key', await keyRow(member, 'Automation').count(), 0)
  heading('A key of a member, with every scope')
  expectEqual('a member’s key reads the team’s carousels', curl(memberKey, 'GET', '/carousels').json.data.length, 1)
  refused('but not its billing', curl(memberKey, 'GET', '/billing'), 403, 'forbidden')
  refused('nor a billing portal', curl(memberKey, 'POST', '/billing/portal-sessions'), 403, 'forbidden')
  refused('nor invites', curl(memberKey, 'POST', '/invites', { body: { emails: ['a@example.com'], role: 'member' } }), 403, 'forbidden')
  heading('The owner, for comparison')
  expectEqual('an owner’s key does', curl(secret, 'GET', '/billing').status, 200)
  d1Rows(`update brand_member set role = 'admin' where brand_id = '${team}' and user_id = '${max}'`)
  heading('The same key, once its owner is an admin')
  expectEqual('an admin’s key reads billing', curl(memberKey, 'GET', '/billing').status, 200)
  refused('and may open a billing portal, once there is a plan', curl(memberKey, 'POST', '/billing/portal-sessions'), 422, 'no_plan')
  await go(member, '/mcp')
  expectEqual('an admin sees the owner’s key, with their name', (await keyRow(member, 'Automation').innerText()).includes('Created by Olive Owner on '), true)
  d1Rows(`update brand_member set role = 'member' where brand_id = '${team}' and user_id = '${max}'`)
  heading('A feature that is on only for some accounts')
  refused('a limited feature says so', curl(secret, 'GET', '/videos'), 403, 'feature_not_enabled')
  heading('A key with only the read scope')
  const readKey = await makeKey(owner, 'Reports', ['Read'])
  refused('a read key can’t write', curl(readKey, 'POST', '/carousels', { body: { title: 'No' } }), 403, 'insufficient_scope')
  heading('Over the rate limit')
  await Promise.all(Array.from({ length: 125 }, () => fetch(`${API}/nope`, { headers: { authorization: `Bearer ${readKey}` } }).then((r) => r.arrayBuffer())))
  const limited = curl(readKey, 'GET', '/brands')
  refused('a key that asks too often waits', limited, 429, 'rate_limited')
  expectEqual('for Retry-After seconds', Number(limited.headers.get('retry-after')) > 0 && limited.headers.get('ratelimit-remaining') === '0', true)

  section('Docs')
  heading('The OpenAPI spec needs no key')
  const spec = curl(null, 'GET', '/openapi.json')
  expectEqual('the spec is OpenAPI 3.1', `${spec.status} ${spec.json.openapi} ${Object.keys(spec.json.paths).length > 50}`, '200 3.1.0 true')
  if (OUT) writeFileSync(`${OUT}/openapi.json`, JSON.stringify(spec.json, null, 2))
  const visitor = (current = await open(chrome, 'visitor'))
  await go(visitor, '/docs/api', 'main button')
  await shots(visitor, 'docs')
  const operations = Object.values(spec.json.paths as Record<string, object>).flatMap((methods) => Object.keys(methods)).length
  // The two downloads run no tool, so only the spec has them.
  expectEqual('the page has every endpoint of the spec', await visitor.locator('main details').count(), operations - 2)
  await visitor.locator('#create_carousel > summary').click()
  await visitor.locator('#create_carousel').getByText('title', { exact: true }).waitFor()
  await shots(visitor, 'docs-endpoint', '#create_carousel')
  await shots(visitor, 'docs-errors', '#errors')
  const marked = visitor.locator('main section section').filter({ hasText: 'Limited access' })
  // The fake .dev.vars turn auto-replies on for everyone, so that group has no label.
  expectEqual('it marks the features that only some accounts have', (await marked.locator('h3').allInnerTexts()).join(), 'Videos,Video comments')
  await shots(visitor, 'docs-limited', '#videos h3')
  await visitor.setViewportSize(PHONE)
  await shots(visitor, 'docs-endpoint-390', '#create_carousel')
  expectEqual('it doesn’t scroll sideways on a phone', await sideways(visitor), false)
  await visitor.context().addCookies([{ name: 'glendy_locale', value: 'ar', url: BASE }])
  await go(visitor, '/docs/api', 'main button')
  expectEqual('nor in ar', await sideways(visitor), false)

  section('Revoke')
  await go(owner, '/mcp')
  expectEqual('the owner sees the member’s key, with their name', (await keyRow(owner, 'Member key').innerText()).includes('Created by Max Member on '), true)
  await shots(owner, 'keys-team', '#api-keys')
  expectEqual('the list says when it was last used', (await keyRow(owner, 'Automation').innerText()).includes('Last used '), true)
  await owner.getByRole('button', { name: 'Revoke Automation' }).click()
  await shots(owner, 'key-revoke')
  await owner.getByRole('dialog').getByRole('button', { name: 'Revoke' }).click()
  await keyRow(owner, 'Automation').waitFor({ state: 'detached' })
  await shots(owner, 'keys-after-revoke', '#api-keys')
  heading('After the key is revoked')
  refused('the next request is refused', curl(secret, 'GET', '/carousels'), 401, 'unauthorized')
  await owner.getByRole('button', { name: 'Revoke Member key' }).click()
  await owner.getByRole('dialog').getByRole('button', { name: 'Revoke' }).click()
  await keyRow(owner, 'Member key').waitFor({ state: 'detached' })
  refused('an owner ends a member’s key too', curl(memberKey, 'GET', '/carousels'), 401, 'unauthorized')
  expectEqual('and is on record for it', d1Rows(`select user_id as id from api_key_event where action = 'key_revoked' and key_id = (select id from api_key where name = 'Member key')`)[0].id, olive)
  expectEqual('each step is on record', d1Rows(`select group_concat(distinct action) as actions from api_key_event where key_id = (select id from api_key where name = 'Automation')`)[0].actions?.toString().split(',').filter((a) => ['key_created', 'create_carousel', 'key_revoked'].includes(a)).length, 3)

  expectEqual('no key reached the server’s log or the transcript', secrets.some((one) => log.includes(one) || transcript.join('').includes(one)), false)
  expectEqual('no page or hydration error', errors.join('\n'), '')
  console.log('\nPASS: all API checks')
} catch (error) {
  await failureShot(current)
  console.error(error)
  console.error(log.slice(-3000))
  process.exitCode = 1
} finally {
  if (OUT) writeFileSync(`${OUT}/curl.md`, `${transcript.join('\n\n')}\n`)
  for (const [name, page] of browsers) {
    await page.context().close()
    await page.video()?.saveAs(`${OUT}/${name}.webm`)
  }
  await chrome.close()
  try {
    if (server.pid) process.kill(-server.pid, 'SIGTERM')
  } catch {
    // Already gone.
  }
  restoreDevVarsAfterVerify()
}
