// Auto-reply failures on a fresh local Worker (port 3151, VERIFY_PORT to change): the real webhook and ReplyWorkflow, the
// fake Meta server, and a local stand-in for PostHog Logs. Each failure must appear once in the Worker's console (what
// Cloudflare keeps) and once in PostHog, as must each send that worked, found by its event id, with Meta's answer and no token, comment, message or
// username; nothing is sent twice; and a PostHog that hangs doesn't hold up a send.
// `-- --wait` also waits out the real two-minute backoff of a rate limit and checks that the reply then goes out once.
// Exits non-zero at the first failed check.
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { parseEnv } from 'node:util'
import { gunzipSync } from 'node:zlib'
import { importKeyring, seal } from '../src/server/social/seal.ts'
import { FAKE_META_PORT, startFakeMeta, type FakeSend } from './fake-meta.ts'
import { d1Rows, until } from './verify-harness.ts'
import { startMcpWorker } from './verify-mcp-worker.ts'

let checks = 0
const expect = (ok: boolean, what: string, detail?: unknown) => {
  if (!ok) throw new Error(`FAIL ${what}${detail === undefined ? '' : `: ${JSON.stringify(detail).slice(0, 1200)}`}`)
  checks++
  console.log(`✓ ${what}`)
}

type Entry = Record<string, string | number | boolean>
type Otlp = { resourceLogs: { scopeLogs: { logRecords: { severityText: string; body: { stringValue: string }; attributes: { key: string; value: Record<string, string | number | boolean> }[] }[] }[] }[] }
const received: Entry[] = []
let auth: string | undefined
let hang = false
const posthog = createServer((req, res) => {
  const chunks: Buffer[] = []
  req.on('data', (c: Buffer) => chunks.push(c))
  req.on('end', () => {
    if (hang) return
    if (req.url?.startsWith('/i/v1/logs')) {
      auth = req.headers.authorization ?? new URL(req.url, 'http://x').searchParams.get('token') ?? undefined
      const body = Buffer.concat(chunks)
      const { resourceLogs } = JSON.parse((body[0] === 0x1f && body[1] === 0x8b ? gunzipSync(body) : body).toString()) as Otlp
      for (const r of resourceLogs.flatMap((l) => l.scopeLogs).flatMap((s) => s.logRecords)) {
        received.push({
          level: r.severityText,
          message: r.body.stringValue,
          // OTLP writes an integer as a string.
          ...Object.fromEntries(r.attributes.map(({ key, value }) => [key, value.intValue === undefined ? Object.values(value)[0] : Number(value.intValue)])),
        })
      }
    }
    res.writeHead(200, { 'content-type': 'application/json' }).end('{}')
  })
})
await new Promise<void>((r) => posthog.listen(0, '127.0.0.1', r))
Object.assign(process.env, {
  VITE_PUBLIC_POSTHOG_PROJECT_TOKEN: 'phc_local_receiver_only',
  VITE_PUBLIC_POSTHOG_HOST: `http://127.0.0.1:${(posthog.address() as { port: number }).port}`,
})

const w = await startMcpWorker(process.env.VERIFY_PORT ?? '3151', 'vl')
const vars = parseEnv(readFileSync('.dev.vars', 'utf8')) as Record<string, string>
const meta = await startFakeMeta(FAKE_META_PORT, { appOrigin: w.base, appSecret: vars.META_APP_SECRET })
const fake = `http://localhost:${FAKE_META_PORT}`
const STUDIO = '17841400123456789'
const SCOPES = ['instagram_basic', 'instagram_manage_insights', 'instagram_manage_comments', 'instagram_manage_messages']
const control = async (path: string, params: Record<string, string>) => (await fetch(`${fake}${path}?${new URLSearchParams(params)}`, { method: 'POST' })).json()

let fan = 0
/** Posts a comment, with the next sends set to fail, and returns its event id. */
async function comment(failures: { public?: string; private?: string }) {
  for (const [send, failure] of Object.entries(failures)) await control('/__fake/instagram/fail', { send, failure })
  const { commentId } = (await control('/__fake/instagram/comment', { account: STUDIO, media: '17841400123456789000', from: `1784149999998${String(++fan).padStart(4, '0')}`, username: 'maya_secret', text: 'link for my wedding' })) as { commentId: string }
  const [row] = d1Rows(`select id from reply_event where comment_id = '${commentId}' order by created_at desc`)
  return { commentId, eventId: String(row.id) }
}
const states = (eventId: string) => d1Rows(`select reply_state as reply, dm_state as dm from reply_event where id = '${eventId}'`)[0] as { reply: string; dm: string }
const settled = (eventId: string, reply: string, dm: string, ms = 20_000) =>
  until(`${reply}/${dm}`, () => { const s = states(eventId); return s.reply === reply && s.dm === dm ? s : null }, ms)
const sends = async (commentId: string) => ((await (await fetch(`${fake}/__fake/instagram/sends`)).json()) as FakeSend[]).filter((s) => s.commentId === commentId).map((s) => s.kind)
const inPosthog = (eventId: string) => received.filter((e) => e.reply_event_id === eventId)
/** The console prints an entry as an object over several lines, so count the event's id. */
const inConsole = (eventId: string) => w.log().split(`reply_event_id: '${eventId}'`).length - 1
const logged = async (eventId: string, n: number) => {
  await until(`${n} entries for ${eventId}`, () => (inPosthog(eventId).length >= n && inConsole(eventId) >= n ? true : null))
  expect(inPosthog(eventId).length === n && inConsole(eventId) === n, `${n} log entr${n === 1 ? 'y' : 'ies'} for the event in the console and the same in PostHog`, [inPosthog(eventId), inConsole(eventId)])
  // Each entry is its own request, so put them back in the order they were sent: the reply, then the message.
  return inPosthog(eventId).sort((a, b) => String(b.channel).localeCompare(String(a.channel)) || Number(a.attempt) - Number(b.attempt))
}
const has = (entry: Entry, want: Entry) => Object.entries(want).every(([k, v]) => entry[k] === v)

try {
  // One connected account whose token the fake issued, and one rule with a public reply and a private message.
  const decide = new URLSearchParams([['redirect_uri', 'http://localhost/cb'], ['state', 's'], ['instagram', 'studio'], ['continue', '1'], ...SCOPES.map((p) => ['permission', p])])
  const code = new URL((await fetch(`${fake}/__fake/decide?${decide}`, { redirect: 'manual' })).headers.get('location')!).searchParams.get('code')!
  const token = ((await (await fetch(`${fake}/v27.0/oauth/access_token?${new URLSearchParams({ client_id: vars.META_APP_ID, client_secret: vars.META_APP_SECRET, redirect_uri: 'http://localhost/cb', code })}`)).json()) as { access_token: string }).access_token
  d1Rows(`INSERT INTO social_account (id, platform, platform_account_id, handle) VALUES ('vl_ig', 'instagram', '${STUDIO}', 'dana.studio')`)
  d1Rows(`INSERT INTO social_connection (id, brand_id, social_account_id, platform, status, scopes, connected_by_user_id, status_changed_at)
    VALUES ('vl_c1', 'vl_b1', 'vl_ig', 'instagram', 'active', '${SCOPES.join(' ')}', 'vl_u1', 0)`)
  d1Rows(`INSERT INTO connection_token (connection_id, access_token, issued_at) VALUES ('vl_c1', '${await seal(await importKeyring(vars.TOKEN_ENCRYPTION_KEY), token, 'vl_c1:access')}', 1)`)
  d1Rows(`INSERT INTO reply_rule (id, brand_id, connection_id, target, trigger, keywords, public_replies, dm_text, status, created_by_user_id)
    VALUES ('vl_r1', 'vl_b1', 'vl_c1', 'all_posts', 'keywords', '["link"]', '["Sent you a hello!"]', 'A private hello', 'active', 'vl_u1')`)
  const ids = { rule_id: 'vl_r1', connection_id: 'vl_c1' }

  console.log('\nThe failure of 2026-12-22: 100/33, then 100/2534014')
  const gone = await comment({ public: 'gone', private: 'no_user' })
  await settled(gone.eventId, 'failed', 'failed')
  const [reply, dm] = await logged(gone.eventId, 2)
  expect(has(reply, { ...ids, level: 'ERROR', channel: 'public_reply', failure_class: 'unknown', platform_error_code: 100, platform_error_subcode: 33, platform_error_type: 'OAuthException', platform_trace_id: 'fake' }), 'the public reply says why', reply)
  expect(has(dm, { ...ids, channel: 'private_message', failure_class: 'permanent', platform_error_subcode: 2534014 }), 'the private message says why', dm)
  console.log(JSON.stringify([reply, dm], null, 2))

  console.log('\nAn answer lost after it posted')
  const lost = await comment({ public: 'lost', private: 'temporary' })
  await settled(lost.eventId, 'uncertain', 'uncertain')
  const unclear = await logged(lost.eventId, 2)
  expect(unclear.every((e) => has(e, { outcome: 'uncertain', failure_class: 'unknown' })) && unclear[0].platform_http_status === 502, 'both are uncertain, never transient', unclear)

  console.log('\nPostHog hangs')
  hang = true
  const slow = await comment({ public: 'failed' })
  const started = Date.now()
  await settled(slow.eventId, 'failed', 'sent')
  const took = Date.now() - started
  hang = false
  expect(took < 2000, `the private message still went out, ${took} ms after the comment, before the log's two-second limit`)
  await until('the send in the console', () => (inConsole(slow.eventId) >= 2 ? true : null))
  expect(inConsole(slow.eventId) === 2 && inPosthog(slow.eventId).length === 0, 'Cloudflare still has the failure and the message that went out')

  console.log('\nA rate limit is transient')
  const limited = await comment({ public: 'rate_transient' })
  const [retrying, out] = await logged(limited.eventId, 2)
  expect(has(retrying, { ...ids, channel: 'public_reply', outcome: 'retrying', attempt: 1, failure_class: 'transient', platform_http_status: 400, platform_error_code: 4, platform_is_transient: true }) && 'retry_at' in retrying, 'it is logged as retrying, with when', retrying)
  expect(has(out, { ...ids, level: 'INFO', channel: 'private_message', outcome: 'sent', queued: false }) && Number(out.waited_ms) >= 0 && Number(out.duration_ms) >= 0, 'the message that went out is logged, with how long the person waited', out)

  if (process.argv.includes('--wait')) {
    console.log('\nThe rate limit, two minutes later')
    await settled(limited.eventId, 'sent', 'sent', 180_000)
    expect(JSON.stringify(await sends(limited.commentId)) === '["private","public"]', 'the message went out at once, then the reply once', await sends(limited.commentId))
    expect(has((await logged(limited.eventId, 3))[1], { outcome: 'sent', attempt: 2, channel: 'public_reply' }), 'the retry that worked is logged as attempt 2')
  } else {
    // It closed the account's public replies for two minutes: open them for the check below.
    d1Rows(`UPDATE reply_event SET reply_state = 'skipped' WHERE id = '${limited.eventId}'`)
    d1Rows(`DELETE FROM reply_lane`)
  }

  console.log('\nA lost permission')
  const denied = await comment({ public: 'permission' })
  await settled(denied.eventId, 'failed', 'failed')
  const [permission] = await logged(denied.eventId, 2)
  expect(has(permission, { outcome: 'failed', failure_code: 'reconnect', failure_class: 'permission', platform_error_code: 10 }), 'it is a permission failure', permission)

  console.log('\nAcross the run')
  const tally = await Promise.all([gone, lost, slow, denied].map((c) => sends(c.commentId)))
  expect(JSON.stringify(tally) === '[[],["public"],["private"],[]]', 'nothing went out twice, and nothing refused went out', tally)
  expect(auth === 'Bearer phc_local_receiver_only' || auth === 'phc_local_receiver_only', 'PostHog gets the project token the app already has')
  const everything = JSON.stringify(received) + w.log()
  for (const [what, secret] of Object.entries({ 'access token': token, comment: 'my wedding', username: 'maya_secret', message: 'private hello' })) expect(!everything.includes(secret), `no ${what} in either log`)
  console.log(`PASS: verify-reply-logs (${checks} checks)`)
} catch (error) {
  console.error(w.log().split('\n').slice(-40).join('\n'))
  throw error
} finally {
  w.stop()
  meta.close()
  posthog.close()
  posthog.closeAllConnections()
}
