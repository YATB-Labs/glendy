// The order auto-reply messages reach Instagram in when an account hits its limit, on a fresh local Worker (port 3152,
// VERIFY_PORT to change) with the real webhook and ReplyWorkflow. The fake Meta stamps every send.
//   npm run verify:reply-queue                 about a minute: starts with the account's last hour almost used up
//   npm run verify:reply-queue -- --refuse     two minutes more: Instagram also refuses in the middle of the backlog
//   npm run verify:reply-queue -- --burst 800  a real burst, then the real hour until Instagram's window has room again
// `--out <file>` writes every comment's times as JSON.
import { readFileSync, writeFileSync } from 'node:fs'
import { parseArgs, parseEnv } from 'node:util'
import { importKeyring, seal } from '../src/server/social/seal.ts'
import { FAKE_INSTAGRAM_ACCOUNTS, FAKE_META_PORT, startFakeMeta, type FakeSend } from './fake-meta.ts'
import { d1Rows, sleep, until } from './verify-harness.ts'
import { startMcpWorker } from './verify-mcp-worker.ts'

const { values: args } = parseArgs({ options: { burst: { type: 'string' }, late: { type: 'string', default: '20' }, out: { type: 'string' }, refuse: { type: 'boolean', default: false } } })
const MINUTE = 60_000
const LIMIT = 750
const quick = !args.burst
const burst = Number(args.burst ?? 30)
/** How many of the burst fit before the limit. */
const ROOM = quick ? 12 : LIMIT

let checks = 0
const expect = (ok: boolean, what: string, detail?: unknown) => {
  if (!ok) throw new Error(`FAIL ${what}${detail === undefined ? '' : `: ${JSON.stringify(detail).slice(0, 1200)}`}`)
  checks++
  console.log(`✓ ${what}`)
}
const clock = (at: number) => new Date(at).toISOString().slice(11, 23)

const w = await startMcpWorker(process.env.VERIFY_PORT ?? '3152', 'vq')
const vars = parseEnv(readFileSync('.dev.vars', 'utf8')) as Record<string, string>
const meta = await startFakeMeta(FAKE_META_PORT, { appOrigin: w.base, appSecret: vars.META_APP_SECRET })
const fake = `http://localhost:${FAKE_META_PORT}`
const { studio, makes } = FAKE_INSTAGRAM_ACCOUNTS
const SCOPES = ['instagram_basic', 'instagram_manage_insights', 'instagram_manage_comments', 'instagram_manage_messages']
const control = async (path: string, params: Record<string, string>) => (await fetch(`${fake}/__fake/instagram/${path}?${new URLSearchParams(params)}`, { method: 'POST' })).json()
const read = async <T>(path: string) => (await (await fetch(`${fake}/__fake/instagram/${path}`)).json()) as T
const sends = (kind: FakeSend['kind']) => read<FakeSend[]>('sends').then((all) => all.filter((s) => s.kind === kind))

type Sent = { n: number; id: string; at: number; group: 'burst' | 'late' }
const comments: Sent[] = []
let fan = 0
async function comment(group: Sent['group'], account: string = studio.id) {
  const at = Date.now()
  const { commentId } = (await control('comment', { account, media: `${account}000`, from: `178414999990${String(++fan).padStart(5, '0')}`, username: `fan_${fan}`, text: 'link' })) as { commentId: string }
  if (account === studio.id) comments.push({ n: comments.length + 1, id: commentId, at, group })
  return commentId
}
/** The account's comments whose message hasn't gone out. */
const unsent = async () => {
  const done = new Set((await sends('private')).map((s) => s.commentId))
  return comments.filter((c) => !done.has(c.id))
}
const dueAt = () => Number(d1Rows(`select retry_at as at from reply_lane where key = 'private:${studio.id}'`)[0]?.at)
const cron = () => fetch(`${w.base}/cdn-cgi/handler/scheduled?cron=${encodeURIComponent('*/5 * * * *')}`)

try {
  const decide = new URLSearchParams([['redirect_uri', 'http://localhost/cb'], ['state', 's'], ['instagram', 'studio'], ['instagram', 'makes'], ['continue', '1'], ...SCOPES.map((p) => ['permission', p])])
  const code = new URL((await fetch(`${fake}/__fake/decide?${decide}`, { redirect: 'manual' })).headers.get('location')!).searchParams.get('code')!
  const token = ((await (await fetch(`${fake}/v27.0/oauth/access_token?${new URLSearchParams({ client_id: vars.META_APP_ID, client_secret: vars.META_APP_SECRET, redirect_uri: 'http://localhost/cb', code })}`)).json()) as { access_token: string }).access_token
  for (const [n, account] of [studio, makes].entries()) {
    d1Rows(`INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES ('vq_ig${n}', 'instagram', '${account.id}', '${account.username}')`)
    d1Rows(`INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at)
      VALUES ('vq_c${n}', 'vq_b1', 'vq_ig${n}', 'instagram', 'active', '${SCOPES.join(' ')}', 'vq_u1', 0)`)
    d1Rows(`INSERT INTO connection_token (connection_id, access_token, issued_at) VALUES ('vq_c${n}', '${await seal(await importKeyring(vars.TOKEN_ENCRYPTION_KEY), token, `vq_c${n}:access`)}', 1)`)
    d1Rows(`INSERT INTO reply_rule (id, brand_id, connection_id, target, trigger, keywords, public_replies, dm_mode, dm_text, dm_button_label, link_url, link_dm_text, link_button_label, status, created_by_user_id)
      VALUES ('vq_r${n}', 'vq_b1', 'vq_c${n}', 'all_posts', 'keywords', '["link"]', '["Sent!"]', 'button', 'Want it?', 'Send it', 'https://example.com/x', 'Here you go', 'Open', 'active', 'vq_u1')`)
  }
  await control('limit', { send: 'private', account: studio.id, max: String(quick ? ROOM : LIMIT) })
  // Quick: all but ROOM of the hour's messages went out an hour ago, so they stop counting when this minute ends.
  if (quick && Date.now() % MINUTE > 35_000) await sleep(MINUTE - (Date.now() % MINUTE))
  if (quick) d1Rows(`INSERT INTO reply_rate (key, window_start, count) VALUES ('private:${studio.id}', ${(Math.floor(Date.now() / MINUTE) - 60) * MINUTE}, ${LIMIT - ROOM})`)

  console.log(`\nA burst of ${burst} comments`)
  const started = Date.now()
  for (let i = 0; i < burst; i++) await comment('burst')
  console.log(`posted in ${((Date.now() - started) / 1000).toFixed(1)} s, from ${clock(started)}`)
  const settled = () => d1Rows(`select count(*) as n from reply_event where dm_state = 'calling' or (dm_state = 'none' and dm_failure_code is null)`)[0].n === 0
  // The last few before the limit go out in line, seconds later.
  await until('the burst to settle', async () => (settled() && (await sends('private')).length >= ROOM ? true : null), 10 * MINUTE)
  await sleep(1000)
  const first = await sends('private')
  const due = dueAt()
  console.log(`${first.length} messages out by ${clock(first.at(-1)!.at)}; ${(await unsent()).length} wait until ${clock(due)}`)
  expect(first.length === ROOM, `Instagram's limit is used in full: ${ROOM} messages right away`, first.length)
  expect((await unsent()).every((c) => c.n > ROOM), 'the ones that wait are the newest', (await unsent()).map((c) => c.n))
  await cron()
  await until('the line in the log', () => (w.log().includes("message: 'Auto-reply line'") ? true : null))
  expect(new RegExp(`message: 'Auto-reply line'[^}]*waiting: ${burst - ROOM},`).test(w.log()), `the sweep logs the ${burst - ROOM} who wait`)
  if (quick) await control('limit', { send: 'private', account: studio.id, max: String(LIMIT) })

  console.log('\nA tap, and another account, during the backlog')
  const before = Date.now()
  await control('tap', { comment: comments[0].id })
  const other = await comment('burst', makes.id)
  const soon = <T,>(what: string, fn: () => Promise<T | undefined>) => until(what, async () => (await fn()) ?? null, 10_000).catch(() => undefined)
  const link = await soon('the link', async () => (await sends('link')).find((s) => s.commentId === comments[0].id))
  const elsewhere = await soon("the other account's message", async () => (await sends('private')).find((s) => s.commentId === other))
  expect(Boolean(link), `the link goes out ${link ? `${link.at - before} ms after the tap` : 'only later'}`)
  expect(Boolean(elsewhere), `the other account's message goes out ${elsewhere ? `after ${elsewhere.at - before} ms` : 'only later'}`)

  if (quick) {
    // Instagram refuses the head of the queue for good.
    const [head] = await unsent()
    await control('fail', { send: 'private', failure: 'failed', comment: head.id })
  }
  console.log(`\nNew comments from five seconds before ${clock(due)}`)
  await sleep(Math.max(0, due - Date.now() - 5000))
  for (let i = 0; i < Number(args.late); i++) {
    if (args.refuse && i === 12) await control('fail', { send: 'private', failure: 'rate' })
    await comment('late')
    await sleep(quick ? 300 : 500)
  }
  const failed = () => Number(d1Rows(`select count(*) as n from reply_event where dm_state = 'failed'`)[0].n)
  await until('the backlog to drain', async () => ((await unsent()).length <= failed() ? true : null), 10 * MINUTE)

  console.log('\nThe order they reached Instagram in')
  const all = await sends('private')
  const at = new Map(all.map((s) => [s.commentId, s.at]))
  const rows = comments.map((c) => ({ ...c, sentAt: at.get(c.id) ?? null }))
  if (args.out) writeFileSync(args.out, JSON.stringify({ due, rows }))
  // Overtaken: a newer comment's message went out while this one still waited.
  const waited = rows.filter((r) => r.sentAt === null || r.sentAt > due)
  const isFailed = (id: string) => d1Rows(`select dm_state as s from reply_event where comment_id = '${id}'`)[0].s === 'failed'
  const overtaken = waited.filter((r) => !isFailed(r.id) && rows.some((o) => o.n > r.n && o.sentAt !== null && (r.sentAt === null || o.sentAt < r.sentAt)))
  const second = waited.filter((r) => r.sentAt !== null).sort((a, b) => a.sentAt! - b.sentAt!)
  for (const r of [...second.slice(0, 6), ...second.slice(-6)]) console.log(`  ${clock(r.sentAt!)}  #${r.n} (${r.group}, commented ${clock(r.at)})`)
  console.log(`${second.length} went out after the wait, ${rows.filter((r) => r.sentAt === null).length} did not; ${overtaken.length} were overtaken by a newer comment`)
  expect(overtaken.length === 0, 'no waiting message was overtaken by a newer comment', overtaken.map((r) => r.n))
  expect(new Set(all.map((s) => s.commentId)).size === all.length, 'no one got a message twice')
  const mine = all.filter((s) => s.accountId === studio.id).map((s) => s.at)
  const peak = Math.max(...mine.map((t) => mine.filter((x) => x > t - 60 * MINUTE && x <= t).length))
  expect(peak <= LIMIT, `at most ${peak} messages in any rolling hour`)
  const refused = (await read<{ at: number; commentId: string }[]>('refused')).length
  expect(refused === (args.refuse ? 1 : 0), `Instagram refused ${refused} calls for its limit`)
  if (quick) expect(failed() === 1, 'the message Instagram refused for good failed alone, and the queue went on')
  await until('the queue run to end', () => (/message: 'Auto-reply queue run ended'[^}]*outcome: 'drained'/.test(w.log()) ? true : null))
  expect(true, 'the queue logs its run: drained')
  // The sweep finds nothing left to restart, and sends nothing again.
  await cron()
  await sleep(3000)
  expect((await sends('private')).length === all.length, 'the recovery sweep sends nothing again')
  console.log(`PASS: verify-reply-queue (${checks} checks)`)
} catch (error) {
  console.error(w.log().split('\n').slice(-40).join('\n'))
  throw error
} finally {
  w.stop()
  meta.close()
  meta.closeAllConnections()
}
