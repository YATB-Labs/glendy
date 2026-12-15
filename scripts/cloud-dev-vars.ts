// Cloud Agent only: Infisical universal auth → Infisical *dev* → .dev.vars (mode 600).
// Never exports prod. Never prints values. Usage: node scripts/cloud-dev-vars.ts
import { spawnSync } from 'node:child_process'
import { renameSync, rmSync, writeFileSync } from 'node:fs'
import { parseEnv } from 'node:util'

const CLIENT_ID = '2b144176-1090-4fcc-81c2-a4309c035d2f'
const PROJECT_ID = 'd0febc96-b2ea-4a16-b7b2-031226ff9809'
const SECRET_ENV = 'INFISICAL_GLENDY_CLIENT_SECRET'
const DEV_VARS = '.dev.vars'
const INFISICAL_ENV = 'dev' as const

function fail(message: string): never {
  console.error(message)
  process.exit(1)
}

function dotenvLine(key: string, value: string) {
  return `${key}=${JSON.stringify(value)}`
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

const secret = process.env[SECRET_ENV]
if (!secret) {
  fail(
    `Missing ${SECRET_ENV}. Add that Cursor Cloud environment secret (Infisical universal auth client secret for the Glendy identity). This start will not fall back to fake .dev.vars. Never export Infisical prod.`,
  )
}

const infisical = spawnSync('infisical', ['--version'], { encoding: 'utf8' })
if ((infisical.error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT') {
  fail('Infisical CLI not found. Rebuild the Cloud Agent environment so baseInstall installs Infisical CLI v0.45.21.')
}

const loginEnv: Record<string, string | undefined> = { ...process.env }
delete loginEnv.INFISICAL_TOKEN
loginEnv.INFISICAL_UNIVERSAL_AUTH_CLIENT_ID = CLIENT_ID
loginEnv.INFISICAL_UNIVERSAL_AUTH_CLIENT_SECRET = secret

const login = spawnSync('infisical', ['login', '--method=universal-auth', '--silent', '--plain'], {
  encoding: 'utf8',
  env: loginEnv as NodeJS.ProcessEnv,
  stdio: ['ignore', 'pipe', 'pipe'],
})
const token = login.stdout.trim()
if (login.status !== 0 || !token) {
  fail(
    `Infisical universal auth failed (exit ${login.status ?? 'none'}). Check ${SECRET_ENV} and that this identity can read Glendy Infisical ${INFISICAL_ENV}.`,
  )
}

const exportEnv: Record<string, string | undefined> = { ...process.env, INFISICAL_TOKEN: token }
delete exportEnv.INFISICAL_UNIVERSAL_AUTH_CLIENT_ID
delete exportEnv.INFISICAL_UNIVERSAL_AUTH_CLIENT_SECRET

const exported = spawnSync(
  'infisical',
  ['export', `--env=${INFISICAL_ENV}`, '--format=dotenv', `--projectId=${PROJECT_ID}`, '--path=/', '--silent'],
  { encoding: 'utf8', env: exportEnv as NodeJS.ProcessEnv, stdio: ['ignore', 'pipe', 'pipe'] },
)
if (exported.status !== 0 || !exported.stdout.trim()) {
  fail(`Could not export Infisical ${INFISICAL_ENV} for project ${PROJECT_ID} (exit ${exported.status ?? 'none'}).`)
}

const vars = parseEnv(exported.stdout) as Record<string, string>
if (!Object.keys(vars).length) fail(`Infisical ${INFISICAL_ENV} export parsed as zero keys.`)
if (!vars.AI_GATEWAY_TOKEN) fail('Infisical dev is missing AI_GATEWAY_TOKEN.')
if (!vars.APIFY_API_TOKEN) fail('Infisical dev is missing APIFY_API_TOKEN.')

vars.BETTER_AUTH_URL = 'http://localhost:3000'
vars.APIFY_API_ORIGIN = 'https://api.apify.com'
vars.AI_GATEWAY_BASE_URL = ''

const pulledAt = new Date().toISOString()
const names = Object.keys(vars).sort()
const body = names.map((name) => dotenvLine(name, vars[name] ?? '')).join('\n')
writeDevVars(
  `# Pulled from Infisical ${INFISICAL_ENV} by scripts/cloud-dev-vars.ts at ${pulledAt}. Overrides: BETTER_AUTH_URL=http://localhost:3000, APIFY_API_ORIGIN=https://api.apify.com, empty AI_GATEWAY_BASE_URL (real Cloudflare AI Gateway). Never commit this file. Never export prod.\n${body}\n`,
)

const authHost = new URL(vars.BETTER_AUTH_URL).host
const apifyHost = new URL(vars.APIFY_API_ORIGIN).host
console.log(`Wrote ${names.length} keys from Infisical ${INFISICAL_ENV} to ${DEV_VARS} (mode 600):`)
for (const name of names) console.log(`  ${name}`)
console.log(`BETTER_AUTH_URL host: ${authHost}`)
console.log(`APIFY_API_ORIGIN host: ${apifyHost}`)
console.log(`AI_GATEWAY_BASE_URL empty: ${vars.AI_GATEWAY_BASE_URL === '' ? 'yes (real AI Gateway)' : 'no'}`)
