// Cloud Agent only: Infisical *dev* → .dev.vars (mode 600).
// Never exports prod. Never prints values. Usage: node scripts/cloud-dev-vars.ts
import { spawnSync } from 'node:child_process'
import { renameSync, rmSync, writeFileSync } from 'node:fs'
import { parseEnv } from 'node:util'

const INFISICAL_URL = 'https://app.infisical.com'
const PROJECT_ID = '432f43d9-c54f-48c6-b9a5-5b9873c48183'
const SECRET_ENV = 'INFISICAL_GLENDY_DEV_TOKEN'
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

const token = process.env[SECRET_ENV]
if (!token) {
  fail(
    `Missing ${SECRET_ENV}. Add the YATB Glendy read-only dev service token to the saved cloud environment. This start will not fall back to fake .dev.vars.`,
  )
}

type ServiceTokenMetadata = {
  projectId?: string
  permissions?: string[]
  scopes?: Array<{ environment: string; secretPath: string }>
}

// For a token with one exact scope, Infisical resolves the export to the token's scope.
// Check that scope before asking the CLI for any values.
let metadata: ServiceTokenMetadata
try {
  const response = await fetch(`${INFISICAL_URL}/api/v2/service-token`, {
    headers: { Authorization: `Bearer ${token}` },
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  })
  if (!response.ok) fail(`Could not verify ${SECRET_ENV} (HTTP ${response.status}).`)
  metadata = await response.json()
} catch {
  fail(`Could not verify ${SECRET_ENV} with Infisical.`)
}

if (
  metadata?.projectId !== PROJECT_ID ||
  metadata.permissions?.length !== 1 ||
  metadata.permissions[0] !== 'read' ||
  metadata.scopes?.length !== 1 ||
  metadata.scopes[0]?.environment !== INFISICAL_ENV ||
  metadata.scopes[0].secretPath !== '/'
) {
  fail(`${SECRET_ENV} must grant read-only access to YATB Glendy dev at /.`)
}

const exported = spawnSync(
  'infisical',
  [
    'export',
    `--domain=${INFISICAL_URL}`,
    `--env=${INFISICAL_ENV}`,
    `--projectId=${PROJECT_ID}`,
    '--path=/',
    '--format=dotenv',
    '--expand=false',
    '--include-imports=false',
    '--silent',
  ],
  { encoding: 'utf8', env: { ...process.env, INFISICAL_TOKEN: token }, stdio: ['ignore', 'pipe', 'pipe'] },
)
if (exported.error && 'code' in exported.error && exported.error.code === 'ENOENT') {
  fail('Infisical CLI not found. Rebuild the Cloud Agent environment so baseInstall installs Infisical CLI v0.45.21.')
}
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
