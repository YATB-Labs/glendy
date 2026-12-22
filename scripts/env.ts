// Infisical is the source of truth for Glendy env vars. See docs/dev-setup.md.
// Usage: node scripts/env.ts pull | pull:prod | push:prod [--dry-run] | check [--json] [--skip=<sources>]
// The Infisical project and the Cloudflare account come from INFISICAL_PROJECT_ID and CLOUDFLARE_ACCOUNT_ID, in the shell
// or .env.production.local.
// Never prints values: only key names and counts.
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline/promises'
import { parseEnv, stripVTControlCharacters, styleText } from 'node:util'
import { unstable_readConfig } from 'wrangler'
import { deployEnv } from './deploy-config.ts'
import { findDrift, SOURCE_LABELS, SOURCES, type Source } from './env-drift.ts'
import { OPTIONAL_SECRETS } from './optional-secrets.ts'

const DEV_VARS = '.dev.vars'
const PROD_MARKER = '# PROD KEYS LOADED INTO .dev.vars'

type InfisicalEnv = 'dev' | 'prod'

/** An expected failure: printed as a message, without a stack trace. */
class Fail extends Error {}

function setting(name: 'INFISICAL_PROJECT_ID' | 'CLOUDFLARE_ACCOUNT_ID') {
  let value: string | undefined
  try {
    value = deployEnv()[name]?.trim()
  } catch (e) {
    throw new Fail((e as Error).message)
  }
  if (!value) throw new Fail(`Set ${name} in your shell or in .env.production.local. See docs/dev-setup.md.`)
  return value
}

const config = () => unstable_readConfig({ config: 'wrangler.jsonc' }, { hideWarnings: true })

const banner = (text: string) => console.log(styleText(['bold', 'white', 'bgRed'], `\n  ${text}  \n`))
const warn = (text: string) => console.log(styleText('yellow', text))
const list = (names: string[]) => names.map((n) => `  ${n}`).join('\n')

/** The last useful lines of a CLI's stderr, without colors, blank lines or Wrangler's bug-report footer. */
function tail(stderr: string) {
  const lines = stripVTControlCharacters(stderr).split('\n').filter((l) => l.trim())
  const footer = lines.findIndex((l) => l.includes('If you think this is a bug'))
  return lines.slice(0, footer === -1 ? undefined : footer).slice(-4).join('\n')
}

function infisicalExport(env: InfisicalEnv) {
  const projectId = setting('INFISICAL_PROJECT_ID')
  // stdin is closed so a missing login fails fast instead of opening the CLI's interactive login.
  const res = spawnSync(
    'infisical',
    ['export', `--env=${env}`, '--format=dotenv', `--projectId=${projectId}`, '--path=/', '--silent'],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  )
  if ((res.error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT') {
    throw new Fail('Infisical CLI not found. Install it with: brew install infisical/get-cli/infisical')
  }
  if (res.error) throw res.error
  if (res.status !== 0 || !res.stdout.trim()) {
    throw new Fail(
      `Could not export Infisical ${env}. Run \`infisical login\` and select a profile with access to the project (or set INFISICAL_TOKEN).`,
    )
  }
  return { text: res.stdout, vars: parseEnv(res.stdout) as Record<string, string> }
}

/** Values that belong to one Cloudflare account. */
const ACCOUNT_BOUND = ['AI_GATEWAY_TOKEN', 'TURNSTILE_SITE_KEY', 'TURNSTILE_SECRET_KEY']

/**
 * Infisical prod's values under the Worker's names. A project that moved accounts keeps the new account's values as
 * `NAME_YATB`. While it has any, a plain account-bound key is the old account's, so it is never used and `moved` is true.
 */
function prodVars(): { vars: Record<string, string>; moved: boolean } {
  const { vars } = infisicalExport('prod')
  const suffixed = Object.entries(vars).filter(([k]) => k.endsWith('_YATB'))
  const plain = Object.entries(vars).filter(([k]) => !k.endsWith('_YATB'))
  const moved = suffixed.length > 0
  return {
    moved,
    vars: Object.fromEntries([
      ...plain,
      ...(moved ? ACCOUNT_BOUND.map((k) => [k, '']) : []),
      ...suffixed.map(([k, v]) => [k.slice(0, -'_YATB'.length), v]),
    ]),
  }
}

const emptyKeys = (vars: Record<string, string>) => Object.keys(vars).filter((k) => !vars[k].trim()).sort()

function wrangler(accountId: string, args: string[], options: { input?: string } = {}) {
  const res = spawnSync('npx', ['wrangler', ...args, '--config', 'wrangler.jsonc'], {
    encoding: 'utf8',
    input: options.input,
    stdio: [options.input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
    env: { ...process.env, CLOUDFLARE_ACCOUNT_ID: accountId },
  })
  if (res.error) throw res.error
  if (res.status !== 0) {
    throw new Fail(`\`wrangler ${args[0]} ${args[1] ?? ''}\` failed. Check \`npx wrangler login\`.\n${options.input === undefined ? tail(res.stderr ?? '') : ''}`)
  }
  return res.stdout ?? ''
}

/** The deployment's account, once the Wrangler login is known to reach it. */
function assertAccount() {
  const accountId = setting('CLOUDFLARE_ACCOUNT_ID')
  const who = JSON.parse(wrangler(accountId, ['whoami', '--json'])) as { accounts?: { id: string }[] }
  if (!who.accounts?.some((a) => a.id === accountId)) {
    throw new Fail(`Your Wrangler login has no access to account ${accountId}. Aborting.`)
  }
  return accountId
}

async function confirm(question: string, word: string) {
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  const answer = await new Promise<string>((resolve) => {
    rl.once('close', () => resolve(''))
    rl.question(`${question}\nType "${word}" to continue: `).then(resolve, () => resolve(''))
  })
  rl.close()
  if (answer.trim() !== word) throw new Fail('Aborted. Nothing changed.')
}

function writeDevVars(content: string) {
  const tmp = `${DEV_VARS}.${process.pid}.tmp`
  try {
    writeFileSync(tmp, content, { mode: 0o600, flag: 'wx' })
    renameSync(tmp, DEV_VARS)
  } finally {
    rmSync(tmp, { force: true })
  }
}

async function pull(env: InfisicalEnv) {
  if (env === 'prod') {
    warn('This copies PRODUCTION secrets from Infisical prod into .dev.vars on this machine.')
    await confirm('Your local dev server will run with production keys until you run `npm run env:pull`.', 'prod')
  }
  const { text, vars } = infisicalExport(env)
  const wasProd = existsSync(DEV_VARS) && readFileSync(DEV_VARS, 'utf8').startsWith(PROD_MARKER)
  const pulledAt = new Date().toISOString()
  const header =
    env === 'prod'
      ? `${PROD_MARKER} from Infisical prod at ${pulledAt}. Run \`npm run env:pull\` to switch back to dev.\n`
      : `# Pulled from Infisical dev at ${pulledAt} by \`npm run env:pull\`. Change values in Infisical, not here.\n`
  writeDevVars(header + text)

  const names = Object.keys(vars).sort()
  console.log(`Wrote ${names.length} keys from Infisical ${env} to ${DEV_VARS} (mode 600):\n${list(names)}`)
  if (env === 'prod') {
    const empty = emptyKeys(vars)
    if (empty.length) warn(`Empty in Infisical prod:\n${list(empty)}`)
    banner('PROD KEYS LOADED INTO .dev.vars')
  } else if (wasProd) {
    console.log('Switched .dev.vars back from prod to dev.')
  }
}

async function pushProd(args: string[]) {
  const unknown = args.filter((a) => a !== '--dry-run')
  if (unknown.length) throw new Fail(`Unknown option ${unknown.join(' ')}. Use --dry-run.`)

  const accountId = assertAccount()
  const worker = config().name!
  const { vars, moved } = prodVars()
  const skipped = emptyKeys(vars)
  const toPush = Object.keys(vars).filter((k) => !skipped.includes(k)).sort()
  console.log(`Worker "${worker}" in account ${accountId}.`)
  console.log(`Would push ${toPush.length} secrets from Infisical prod:\n${list(toPush)}`)
  if (skipped.length) warn(`Skipping ${skipped.length} keys with empty values in Infisical prod:\n${list(skipped)}`)
  if (args.includes('--dry-run')) {
    console.log('Dry run: wrangler secret bulk was not called.')
    return
  }
  const missingMoved = moved ? ACCOUNT_BOUND.filter((k) => !vars[k]?.trim()) : []
  if (missingMoved.length) throw new Fail(`Set ${missingMoved.map((k) => `${k}_YATB`).join(', ')} in Infisical prod before pushing.`)
  const missing = (config().secrets?.required ?? []).filter((k: string) => !vars[k]?.trim())
  if (missing.length) throw new Fail(`Set ${missing.join(', ')} in Infisical prod before pushing.`)

  await confirm(`This overwrites these secrets on Worker "${worker}" in account ${accountId} immediately.`, worker)
  // Values go through stdin, never argv or a file.
  wrangler(accountId, ['secret', 'bulk', '--name', worker], { input: JSON.stringify(Object.fromEntries(toPush.map((k) => [k, vars[k]]))) })
  console.log(`Pushed ${toPush.length} secrets to account ${accountId}.`)
}

function check(args: string[]) {
  const json = args.includes('--json')
  const skipArg = args.find((a) => a.startsWith('--skip='))?.slice('--skip='.length)
  const skip = new Set((skipArg?.split(',') ?? []).flatMap((s) => (s === 'infisical' ? ['dev', 'prod'] : [s])))
  const unknown = [...args.filter((a) => a !== '--json' && !a.startsWith('--skip=')), ...[...skip].filter((s) => !SOURCES.includes(s as Source))]
  if (unknown.length) throw new Fail(`Unknown option or source: ${unknown.join(', ')}. Sources: infisical, ${SOURCES.join(', ')}.`)

  const names: Partial<Record<Source, Set<string>>> = {}
  const unavailable: Partial<Record<Source, string>> = {}
  let emptyInProd = new Set<string>()
  // wrangler.jsonc `vars` are config that .dev.vars may override (the fake TikTok origins), not secrets.
  const vars = new Set(Object.keys(config().vars))
  const read = (source: Source, keys: () => string[]) => {
    if (skip.has(source)) return
    try {
      names[source] = new Set(keys().filter((k) => !vars.has(k)))
    } catch (e) {
      if (!(e instanceof Fail)) throw e
      unavailable[source] = e.message
    }
  }
  read('example', () => Object.keys(parseEnv(readFileSync('.dev.vars.example', 'utf8'))))
  read('dev', () => Object.keys(infisicalExport('dev').vars))
  read('prod', () => {
    const { vars } = prodVars()
    emptyInProd = new Set(emptyKeys(vars))
    return Object.keys(vars)
  })
  read('worker', () => {
    const secrets = JSON.parse(wrangler(assertAccount(), ['secret', 'list', '--format', 'json', '--name', config().name!])) as { name: string }[]
    return secrets.map((s) => s.name)
  })
  read('required', () => config().secrets?.required ?? [])

  const drift = findDrift(names, emptyInProd)
  const ok = drift.clean && !Object.keys(unavailable).length
  process.exitCode = ok ? 0 : 1

  if (json) {
    console.log(JSON.stringify({ ok, ...drift, skipped: [...skip], unavailable, optional: OPTIONAL_SECRETS }, null, 2))
    return
  }
  console.log('Comparing key names (never values).')
  for (const source of SOURCES) {
    const label = SOURCE_LABELS[source]
    const d = drift.sources.find((s) => s.source === source)
    if (skip.has(source)) console.log(`- ${label}: skipped`)
    else if (unavailable[source]) console.log(`! ${label}: unavailable (skip with --skip=${source})\n    ${unavailable[source]!.replaceAll('\n', '\n    ')}`)
    else if (d && !d.missing.length && !d.extra.length) console.log(`✓ ${label}`)
    else if (d) {
      console.log(`✗ ${label}`)
      if (d.missing.length) console.log(`    missing: ${d.missing.join(', ')}`)
      if (d.extra.length) console.log(`    extra (not in Infisical): ${d.extra.join(', ')}`)
    }
  }
  if (drift.emptyRequiredInProd.length) {
    console.log(`✗ Required by the Worker but empty in Infisical prod, so push skips them and Infisical doesn't hold the live value:\n    ${drift.emptyRequiredInProd.join(', ')}`)
  }
  console.log(`  Allowed to be absent from the Worker and secrets.required (optional): ${OPTIONAL_SECRETS.join(', ')}`)
  console.log(ok ? 'No drift.' : drift.clean ? 'No drift in the sources read, but some could not be read.' : 'Drift found.')
}

const [command, ...args] = process.argv.slice(2)
try {
  if (command === 'pull') await pull('dev')
  else if (command === 'pull:prod') await pull('prod')
  else if (command === 'push:prod') await pushProd(args)
  else if (command === 'check') check(args)
  else throw new Fail('Usage: node scripts/env.ts pull | pull:prod | push:prod [--dry-run] | check [--json] [--skip=<sources>]')
} catch (e) {
  if (!(e instanceof Fail)) throw e
  console.error(styleText('red', e.message))
  process.exitCode = 1
}
