import { spawn } from 'node:child_process'
import { until } from './verify-harness.ts'
export const BASE = `http://localhost:${process.env.PORT_}`
export const OUT = process.env.OUT_!
let log = ''
export const serverLog = () => log
export async function serve(agent: string) {
  const p = spawn('npx', ['vite', 'dev', '--port', process.env.PORT_!, '--strictPort'], { detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GLENDY_LOCAL_BINDINGS: '1', GLENDY_AGENT_ENABLED: agent } })
  p.stdout!.on('data', (d) => (log += d)); p.stderr!.on('data', (d) => (log += d))
  await until('server', () => fetch(BASE + '/login').then((r) => (r.ok ? true : null), () => null), 45_000).catch((e) => { console.log(log.slice(-2500)); process.kill(-p.pid!, 'SIGTERM'); throw e })
  return async () => { const done = new Promise((r) => p.once('exit', r)); process.kill(-p.pid!, 'SIGTERM'); await done }
}
