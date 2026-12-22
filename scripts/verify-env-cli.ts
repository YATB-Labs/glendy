// Drives the env CLI (scripts/env.ts) end to end with no real Infisical or Cloudflare call: stub `infisical` and
// `npx wrangler` binaries go first on PATH, and the CLI runs in a temporary directory with copies of the config files.
// Every Infisical value is a canary string, and every run's output must not contain one: the CLI prints names only.
// It also asserts that `wrangler secret bulk` never runs. Exits non-zero at the first failed check.
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseEnv } from 'node:util'

const ENV_TS = resolve('scripts/env.ts')
const ACCOUNT_ID = 'a'.repeat(32)
const dir = mkdtempSync(join(tmpdir(), 'verify-env-cli-'))
const bin = join(dir, 'bin')
const canary = `canary-${randomBytes(8).toString('hex')}`
const keys = Object.keys(parseEnv(readFileSync('.dev.vars.example', 'utf8')))
// A value kept under NAME_YATB from an account move, which push:prod must send as NAME.
const stubbed = [...keys, 'TURNSTILE_SITE_KEY_YATB']
for (const f of ['.dev.vars.example', 'wrangler.jsonc']) copyFileSync(f, join(dir, f))
// Wrangler checks that the config's Dockerfile exists.
mkdirSync(join(dir, 'containers/media'), { recursive: true })
copyFileSync('containers/media/Dockerfile', join(dir, 'containers/media/Dockerfile'))

const stub = (name: string, body: string) => {
  writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`)
  chmodSync(join(bin, name), 0o755)
}
spawnSync('mkdir', [bin])
// INFISICAL_STUB=fail stands in for no login.
stub('infisical', `[ "$INFISICAL_STUB" = fail ] && exit 1\ncat <<'EOF'\n${stubbed.map((k) => `${k}='${canary}'`).join('\n')}\nEOF`)
stub(
  'npx',
  `shift
case "$1 $2" in
  "whoami --json") echo '{"accounts":[{"id":"${ACCOUNT_ID}"}]}' ;;
  "secret list") echo '[]' ;;
  "secret bulk") touch "${join(dir, 'bulk-called')}"; exit 1 ;;
  *) exit 1 ;;
esac`,
)

let checks = 0
const expect = (ok: boolean, what: string, detail?: string) => {
  if (!ok) throw new Error(`FAIL ${what}${detail ? `\n${detail.split(canary).join('<canary>')}` : ''}`)
  checks++
  console.log(`✓ ${what}`)
}
const run = (args: string[], { input = '', env = {} }: { input?: string; env?: Record<string, string> } = {}) => {
  const res = spawnSync(process.execPath, [ENV_TS, ...args], { cwd: dir, input, encoding: 'utf8', env: { ...process.env, CLOUDFLARE_ACCOUNT_ID: ACCOUNT_ID, INFISICAL_PROJECT_ID: 'stub-project', ...env, PATH: `${bin}:${process.env.PATH}`, NO_COLOR: '1' } })
  const out = `${res.stdout}${res.stderr}`
  expect(!out.includes(canary), `env ${args.join(' ')}: prints no secret value`, out)
  return { code: res.status, out }
}
const devVars = join(dir, '.dev.vars')

try {
  let r = run(['pull'])
  expect(r.code === 0 && (statSync(devVars).mode & 0o777) === 0o600, 'pull writes .dev.vars with mode 600', r.out)
  expect(keys.every((k) => k in parseEnv(readFileSync(devVars, 'utf8'))) && r.out.includes(`Wrote ${stubbed.length} keys`), `pull writes and names all ${stubbed.length} keys`, r.out)

  const before = readFileSync(devVars, 'utf8')
  r = run(['pull:prod'], { input: 'no\n' })
  expect(r.code === 1 && r.out.includes('Aborted. Nothing changed.') && readFileSync(devVars, 'utf8') === before, 'pull:prod answered "no" aborts and leaves .dev.vars alone', r.out)
  r = run(['pull:prod'], { input: 'prod\n' })
  expect(r.code === 0 && readFileSync(devVars, 'utf8').startsWith('# PROD KEYS LOADED INTO .dev.vars'), 'pull:prod answered "prod" marks the first line', r.out)
  r = run(['pull'])
  expect(r.code === 0 && r.out.includes('Switched .dev.vars back from prod to dev.'), 'pull after prod says it switched back to dev', r.out)

  r = run(['push:prod', '--dry-run'])
  expect(r.code === 0 && r.out.includes('Dry run: wrangler secret bulk was not called.') && !existsSync(join(dir, 'bulk-called')), 'push:prod --dry-run lists names and never calls secret bulk', r.out)
  expect(!r.out.includes('_YATB') && r.out.includes('  TURNSTILE_SITE_KEY\n'), 'push:prod sends NAME_YATB as NAME', r.out)
  r = run(['push:prod'])
  expect(r.code === 1 && r.out.includes('Set AI_GATEWAY_TOKEN_YATB, TURNSTILE_SECRET_KEY_YATB in Infisical prod'), "push:prod refuses the old account's plain keys when a NAME_YATB one is missing", r.out)
  writeFileSync(join(dir, '.env.production.local'), `CLOUDFLARE_ACCOUNT_ID=${'b'.repeat(32)}\n`)
  r = run(['push:prod', '--dry-run'])
  expect(r.code === 1 && r.out.includes('CLOUDFLARE_ACCOUNT_ID in your shell differs'), 'push:prod aborts when the shell and the file name different accounts', r.out)
  rmSync(join(dir, '.env.production.local'))
  r = run(['push:prod', '--dryrun'])
  expect(r.code === 1 && r.out.includes('Unknown option --dryrun'), 'push:prod --dryrun (a typo) is rejected', r.out)
  r = run(['push:prod', '--dry-run'], { env: { CLOUDFLARE_ACCOUNT_ID: '0'.repeat(32) } })
  expect(r.code === 1 && r.out.includes('has no access to account'), 'push:prod to an account the login cannot reach aborts', r.out)
  r = run(['push:prod', '--dry-run'], { env: { CLOUDFLARE_ACCOUNT_ID: '' } })
  expect(r.code === 1 && r.out.includes('Set CLOUDFLARE_ACCOUNT_ID'), 'push:prod without an account names the missing setting', r.out)
  r = run(['pull'], { env: { INFISICAL_PROJECT_ID: '' } })
  expect(r.code === 1 && r.out.includes('Set INFISICAL_PROJECT_ID'), 'pull without a project names the missing setting', r.out)
  expect(!existsSync(join(dir, 'bulk-called')), 'no run called wrangler secret bulk')

  r = run(['pull'], { env: { INFISICAL_STUB: 'fail' } })
  expect(r.code === 1 && r.out.includes('infisical login'), 'pull with no Infisical login names `infisical login`', r.out)
  r = run(['check', '--skip=worker', '--json'])
  const report = JSON.parse(r.out.slice(r.out.indexOf('{'))) as { ok: boolean; skipped: string[] }
  expect(typeof report.ok === 'boolean' && report.skipped.includes('worker'), 'check --skip=worker --json answers a report', r.out)
  console.log(`PASS: ${checks} checks`)
} finally {
  rmSync(dir, { recursive: true, force: true })
}
