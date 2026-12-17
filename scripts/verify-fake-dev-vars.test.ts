import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseEnv } from 'node:util'
import { afterEach, expect, it } from 'vitest'

let dir = ''
afterEach(() => rmSync(dir, { recursive: true, force: true }))

it("writes fakes the app accepts, a token key of 32 base64 bytes among them, and keeps the creator's file aside", () => {
  dir = mkdtempSync(join(tmpdir(), 'fake-dev-vars-'))
  copyFileSync('.dev.vars.example', join(dir, '.dev.vars.example'))
  writeFileSync(join(dir, '.dev.vars'), 'TIKTOK_AUTH_ORIGIN=https://www.tiktok.com\nTOKEN_ENCRYPTION_KEY=real\n')
  const module = JSON.stringify(resolve('scripts/verify-fake-dev-vars.ts'))
  execFileSync(process.execPath, ['--input-type=module', '-e', `(await import(${module})).installFakeDevVarsForVerify()`], { cwd: dir, stdio: 'pipe' })
  const fake = parseEnv(readFileSync(join(dir, '.dev.vars'), 'utf8')) as Record<string, string>
  expect(Buffer.from(fake.TOKEN_ENCRYPTION_KEY, 'base64')).toHaveLength(32)
  expect(fake.BETTER_AUTH_SECRET.length).toBeGreaterThanOrEqual(32)
  expect(readFileSync(join(dir, '.dev.vars.verify-backup'), 'utf8')).toContain('TOKEN_ENCRYPTION_KEY=real')
})
