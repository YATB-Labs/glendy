import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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

it('writes the fakes on a fresh checkout with no .dev.vars, and removes them on restore', () => {
  dir = mkdtempSync(join(tmpdir(), 'fake-dev-vars-'))
  copyFileSync('.dev.vars.example', join(dir, '.dev.vars.example'))
  const module = JSON.stringify(resolve('scripts/verify-fake-dev-vars.ts'))
  const script = `import { existsSync } from 'node:fs'; const m = await import(${module}); m.installFakeDevVarsForVerify(); console.log('wrote', existsSync('.dev.vars')); m.restoreDevVarsAfterVerify()`
  expect(execFileSync(process.execPath, ['--input-type=module', '-e', script], { cwd: dir, encoding: 'utf8' })).toContain('wrote true')
  expect(existsSync(join(dir, '.dev.vars'))).toBe(false)
})

it("serves a Worker on its own port: swaps in BETTER_AUTH_URL even over another run's fakes, then restores them", () => {
  dir = mkdtempSync(join(tmpdir(), 'fake-dev-vars-'))
  copyFileSync('.dev.vars.example', join(dir, '.dev.vars.example'))
  const module = JSON.stringify(resolve('scripts/verify-fake-dev-vars.ts'))
  const run = (code: string) => execFileSync(process.execPath, ['--input-type=module', '-e', `const m = await import(${module}); ${code}`], { cwd: dir, stdio: 'pipe' })
  run('m.installFakeDevVarsForVerify()')
  const before = readFileSync(join(dir, '.dev.vars'), 'utf8')
  run("m.installFakeDevVarsForVerify('http://localhost:3143')")
  const vars = parseEnv(readFileSync(join(dir, '.dev.vars'), 'utf8')) as Record<string, string>
  expect([vars.BETTER_AUTH_URL, vars.AI_GATEWAY_BASE_URL]).toEqual(['http://localhost:3143', 'http://localhost:3104'])
  run('m.restoreDevVarsAfterVerify()')
  expect(readFileSync(join(dir, '.dev.vars'), 'utf8')).toBe(before)
})
