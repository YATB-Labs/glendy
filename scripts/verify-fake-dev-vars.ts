// verify:flow and the verify scripts must use fake TikTok/Meta/Apify/AI origins so it stays deterministic and unpaid.
// When .dev.vars is Infisical cloud-real, copy it aside and write the example fakes for the run.
import { randomBytes } from 'node:crypto'
import { chmodSync, copyFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { FAKE_AI_PORT } from './fake-ai.ts'
import { FAKE_APIFY_PORT } from './fake-apify.ts'
import { FAKE_META_PORT } from './fake-meta.ts'
import { FAKE_TIKTOK_PORT } from './fake-tiktok.ts'

const DEV_VARS = '.dev.vars'
const BACKUP = '.dev.vars.verify-backup'
const EXAMPLE = '.dev.vars.example'
// Names a price so that a seeded add-on counts. Nothing reaches Stripe: the fake file has no key.
const FAKE_ADDON_PRICE = 'price_verify_addon'
// Shows the YouTube card, whose requests all go to the fake.
const FAKE_GOOGLE_CLIENT = 'fake-google-client'

function isFakeDevVars(vars: Record<string, string | undefined>, authUrl: string | undefined, extra: Record<string, string>) {
  return (
    Object.entries(extra).every(([name, value]) => vars[name] === value) &&
    (!authUrl || vars.BETTER_AUTH_URL === authUrl) &&
    vars.TIKTOK_AUTH_ORIGIN === `http://localhost:${FAKE_TIKTOK_PORT}` &&
    vars.META_AUTH_ORIGIN === `http://localhost:${FAKE_META_PORT}` &&
    vars.APIFY_API_ORIGIN === `http://localhost:${FAKE_APIFY_PORT}` &&
    vars.AI_GATEWAY_BASE_URL === `http://localhost:${FAKE_AI_PORT}` &&
    vars.GOOGLE_CLIENT_ID === FAKE_GOOGLE_CLIENT &&
    vars.STRIPE_AUTO_REPLY_ADDON_PRICE_ID === FAKE_ADDON_PRICE
  )
}

function writeMode600(path: string, content: string) {
  writeFileSync(path, content, { mode: 0o600 })
}

// Set when the run wrote .dev.vars where there was none, so cleanup removes it instead of restoring a backup.
let created = false

export function restoreDevVarsAfterVerify() {
  if (created) {
    rmSync(DEV_VARS, { force: true })
    created = false
    console.log('verify: removed the fake .dev.vars it wrote')
  }
  if (!existsSync(BACKUP)) return
  copyFileSync(BACKUP, DEV_VARS)
  chmodSync(DEV_VARS, 0o600)
  rmSync(BACKUP)
  console.log('verify: restored the previous .dev.vars after the fake copy')
}

/** `authUrl` serves the Worker on a port of its own: Better Auth and the MCP resource URL follow BETTER_AUTH_URL. `extra` turns on what the example leaves empty. */
export function installFakeDevVarsForVerify(authUrl?: string, extra: Record<string, string> = {}) {
  // First, so that a second call in one run keeps what the script changed in the fake file.
  if (existsSync(DEV_VARS) && isFakeDevVars(parseEnv(readFileSync(DEV_VARS, 'utf8')) as Record<string, string | undefined>, authUrl, extra)) return
  if (existsSync(BACKUP)) restoreDevVarsAfterVerify()
  if (existsSync(DEV_VARS)) {
    copyFileSync(DEV_VARS, BACKUP)
    chmodSync(BACKUP, 0o600)
  } else created = true

  const secret = process.env.VERIFY_FAKE_AUTH_SECRET ?? 'verify-flow-fake-better-auth-secret-32b'
  // src/server/social/seal.ts opens only a base64-encoded 32-byte key.
  const tokenKey = randomBytes(32).toString('base64')
  let s = readFileSync(EXAMPLE, 'utf8')
    .replace(/^BETTER_AUTH_SECRET=.*$/m, `BETTER_AUTH_SECRET=${secret}`)
    .replace(/^TOKEN_ENCRYPTION_KEY=.*$/m, `TOKEN_ENCRYPTION_KEY=${tokenKey}`)
    .replace(/^GOOGLE_CLIENT_ID=.*$/m, `GOOGLE_CLIENT_ID=${FAKE_GOOGLE_CLIENT}`)
    .replace(/^GOOGLE_CLIENT_SECRET=.*$/m, 'GOOGLE_CLIENT_SECRET=fake-google-secret')
    .replace(/^AI_GATEWAY_BASE_URL=.*$/m, `AI_GATEWAY_BASE_URL=http://localhost:${FAKE_AI_PORT}`)
    .replace(/^STRIPE_AUTO_REPLY_ADDON_PRICE_ID=.*$/m, `STRIPE_AUTO_REPLY_ADDON_PRICE_ID=${FAKE_ADDON_PRICE}`)
  if (authUrl) s = s.replace(/^BETTER_AUTH_URL=.*$/m, `BETTER_AUTH_URL=${authUrl}`)
  for (const [name, value] of Object.entries(extra)) s = s.replace(new RegExp(`^${name}=.*$`, 'm'), `${name}=${value}`)
  writeMode600(DEV_VARS, s)
  console.log(
    'verify: wrote a fake .dev.vars from .dev.vars.example with the fake AI server (TikTok/Meta/Apify/AI/YouTube on :3101–:3105). Infisical file restored on exit.',
  )
}
