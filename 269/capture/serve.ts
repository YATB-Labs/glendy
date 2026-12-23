// Fresh local state + fake .dev.vars + vite dev on 3977, left up for seed.ts and shoot.ts. SIGTERM stops it.
import { spawn } from 'node:child_process'
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { installFakeDevVarsForVerify, restoreDevVarsAfterVerify } from '../../scripts/verify-fake-dev-vars.ts'
import { freshState } from '../../scripts/verify-state.ts'
if (!existsSync('.wrangler/verify/run-capture')) freshState('capture')
installFakeDevVarsForVerify('http://localhost:3977')
// As on glendy.ai: no built-in agent chat, and MCP calls metered.
writeFileSync('.dev.vars', readFileSync('.dev.vars', 'utf8').replace(/^GLENDY_AGENT_ENABLED=.*$/m, 'GLENDY_AGENT_ENABLED=false'))
writeFileSync('.pr-artifacts/capture/server.log', '')
const s = spawn('npx', ['vite', 'dev', '--port', '3977', '--strictPort'], { detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GLENDY_LOCAL_BINDINGS: '1', BILLING_ENABLED: 'true', VERIFY_STATE: '.wrangler/verify/run-capture' } })
for (const o of [s.stdout, s.stderr]) o.on('data', (d: Buffer) => appendFileSync('.pr-artifacts/capture/server.log', d))
const stop = () => { try { process.kill(-s.pid!, 'SIGTERM') } catch { /* already gone */ } restoreDevVarsAfterVerify(); process.exit(0) }
process.on('SIGTERM', stop); process.on('SIGINT', stop); s.on('exit', stop)
