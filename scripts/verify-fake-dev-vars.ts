// verify:flow must use fake TikTok/Meta/Apify/AI origins so it stays deterministic and unpaid.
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

function isFakeDevVars(vars: Record<string, string | undefined>) {
  return (
    vars.TIKTOK_AUTH_ORIGIN === `http://localhost:${FAKE_TIKTOK_PORT}` &&
    vars.META_AUTH_ORIGIN === `http://localhost:${FAKE_META_PORT}` &&
    vars.APIFY_API_ORIGIN === `http://localhost:${FAKE_APIFY_PORT}` &&
    vars.AI_GATEWAY_BASE_URL === `http://localhost:${FAKE_AI_PORT}`
  )
}

function writeMode600(path: string, content: string) {
  writeFileSync(path, content, { mode: 0o600 })
}

export function restoreDevVarsAfterVerify() {
  if (!existsSync(BACKUP)) return
  copyFileSync(BACKUP, DEV_VARS)
  chmodSync(DEV_VARS, 0o600)
  rmSync(BACKUP)
  console.log('verify:flow: restored the previous .dev.vars after the fake copy')
}

export function installFakeDevVarsForVerify() {
  if (existsSync(BACKUP)) restoreDevVarsAfterVerify()
  if (!existsSync(DEV_VARS)) {
    throw new Error('verify:flow needs .dev.vars (Infisical cloud pull, or a copy of .dev.vars.example)')
  }
  const current = parseEnv(readFileSync(DEV_VARS, 'utf8')) as Record<string, string | undefined>
  if (isFakeDevVars(current)) return

  copyFileSync(DEV_VARS, BACKUP)
  chmodSync(BACKUP, 0o600)

  const secret = process.env.VERIFY_FAKE_AUTH_SECRET ?? 'verify-flow-fake-better-auth-secret-32b'
  // src/server/social/seal.ts opens only a base64-encoded 32-byte key.
  const tokenKey = randomBytes(32).toString('base64')
  const s = readFileSync(EXAMPLE, 'utf8')
    .replace(/^BETTER_AUTH_SECRET=.*$/m, `BETTER_AUTH_SECRET=${secret}`)
    .replace(/^TOKEN_ENCRYPTION_KEY=.*$/m, `TOKEN_ENCRYPTION_KEY=${tokenKey}`)
    .replace(/^AI_GATEWAY_BASE_URL=.*$/m, `AI_GATEWAY_BASE_URL=http://localhost:${FAKE_AI_PORT}`)
  writeMode600(DEV_VARS, s)
  console.log(
    'verify:flow: wrote a fake .dev.vars from .dev.vars.example with the fake AI server (TikTok/Meta/Apify/AI on :3101–:3104). Infisical file restored on exit.',
  )
}
