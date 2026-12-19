// Drives the env CLI (scripts/env.ts) end to end with no real Infisical or Cloudflare call: stub `infisical` and
// `npx wrangler` binaries go first on PATH, and the CLI runs in a temporary directory with copies of the config files.
// Every Infisical value is a canary string, and every run's output must not contain one: the CLI prints names only.
// It also asserts that `wrangler secret bulk` never runs. Exits non-zero at the first failed check.
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { chmodSync, copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseEnv } from 'node:util'
import { YATB_ACCOUNT_ID } from './wrangler-config.ts'

const ENV_TS = resolve('scripts/env.ts')
const dir = mkdtempSync(join(tmpdir(), 'verify-env-cli-'))
const bin = join(dir, 'bin')
const canary = `canary-${randomBytes(8).toString('hex')}`
const keys = Object.keys(parseEnv(readFileSync('.dev.vars.example', 'utf8')))
for (const f of ['.dev.vars.example', 'wrangler.jsonc']) copyFileSync(f, join(dir, f))

const stub = (name: string, body: string) => {
  writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`)
  chmodSync(join(bin, name), 0o755)
}
spawnSync('mkdir', [bin])
// INFISICAL_STUB=fail stands in for no login.
stub('infisical', `[ "$INFISICAL_STUB" = fail ] && exit 1\ncat <<'EOF'\n${keys.map((k) => `${k}='${canary}'`).join('\n')}\nEOF`)
stub(
  'npx',
  `shift
case "$1 $2" in
  "whoami --json") echo '{"accounts":[{"id":"${YATB_ACCOUNT_ID}"}]}' ;;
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
  const res = spawnSync(process.execPath, [ENV_TS, ...args], { cwd: dir, input, encoding: 'utf8', env: { ...process.env, ...env, PATH: `${bin}:${process.env.PATH}`, NO_COLOR: '1' } })
  const out = `${res.stdout}${res.stderr}`
  expect(!out.includes(canary), `env ${args.join(' ')}: prints no secret value`, out)
  return { code: res.status, out }
}
const devVars = join(dir, '.dev.vars')

try {
  let r = run(['pull'])
  expect(r.code === 0 && (statSync(devVars).mode & 0o777) === 0o600, 'pull writes .dev.vars with mode 600', r.out)
  expect(keys.every((k) => k in parseEnv(readFileSync(devVars, 'utf8'))) && r.out.includes(`Wrote ${keys.length} keys`), `pull writes and names all ${keys.length} keys`, r.out)

  const before = readFileSync(devVars, 'utf8')
  r = run(['pull:prod'], { input: 'no\n' })
  expect(r.code === 1 && r.out.includes('Aborted. Nothing changed.') && readFileSync(devVars, 'utf8') === before, 'pull:prod answered "no" aborts and leaves .dev.vars alone', r.out)
  r = run(['pull:prod'], { input: 'prod\n' })
  expect(r.code === 0 && readFileSync(devVars, 'utf8').startsWith('# PROD KEYS LOADED INTO .dev.vars'), 'pull:prod answered "prod" marks the first line', r.out)
  r = run(['pull'])
  expect(r.code === 0 && r.out.includes('Switched .dev.vars back from prod to dev.'), 'pull after prod says it switched back to dev', r.out)

  r = run(['push:prod', '--dry-run'])
  expect(r.code === 0 && r.out.includes('Dry run: wrangler secret bulk was not called.') && !existsSync(join(dir, 'bulk-called')), 'push:prod --dry-run lists names and never calls secret bulk', r.out)
  r = run(['push:prod', '--dryrun'])
  expect(r.code === 1 && r.out.includes('Unknown option --dryrun'), 'push:prod --dryrun (a typo) is rejected', r.out)
  r = run(['push:prod', '--dry-run'], { env: { CLOUDFLARE_ACCOUNT_ID: '0'.repeat(32) } })
  expect(r.code === 1 && r.out.includes('does not match the selected account'), 'push:prod with another CLOUDFLARE_ACCOUNT_ID aborts', r.out)
  r = run(['push:prod', '--yatb', '--dry-run'])
  expect(r.code === 1 && r.out.includes('.wrangler-yatb.jsonc'), 'push:prod --yatb without the generated config aborts', r.out)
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
