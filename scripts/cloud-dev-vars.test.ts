import { spawnSync } from 'node:child_process'
import { expect, test } from 'vitest'

test('cloud-dev-vars fails when INFISICAL_GLENDY_CLIENT_SECRET is missing and does not invent fakes', () => {
  const env = { ...process.env }
  delete env.INFISICAL_GLENDY_CLIENT_SECRET
  const res = spawnSync(process.execPath, ['scripts/cloud-dev-vars.ts'], { encoding: 'utf8', env })
  expect(res.status).toBe(1)
  expect(res.stderr).toContain('INFISICAL_GLENDY_CLIENT_SECRET')
  expect(res.stderr).toContain('will not fall back')
})
