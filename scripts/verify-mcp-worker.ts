// A fresh local Worker for an MCP verify script: the fake .dev.vars on its own port, two seeded users with a brand and
// an OAuth grant each, `vite dev` on local bindings, and the fake AI server. Tokens stay in memory and are never printed.
import { execFileSync, spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { startFakeAi } from './fake-ai.ts'
import { installFakeDevVarsForVerify, restoreDevVarsAfterVerify } from './verify-fake-dev-vars.ts'
import { freshState } from './verify-state.ts'

export type Rpc = { result?: { content?: { type: string; data?: string; mimeType?: string }[]; structuredContent?: Record<string, unknown>; isError?: boolean } & Record<string, unknown>; error?: { code: number; message: string } }

/** Users `<prefix>_u1` and `<prefix>_u2`, with brands `<prefix>_b1` and `<prefix>_b2`. */
export async function startMcpWorker(port: string, prefix: string) {
  const base = `http://localhost:${port}`
  const mcpUrl = `${base}/api/mcp`
  installFakeDevVarsForVerify(base)
  const stateDir = (process.env.VERIFY_STATE ??= freshState(Date.now()))
  const tokens = [1, 2].map(() => `glendy_at_${randomBytes(24).toString('hex')}`)
  const sha = (s: string) => createHash('sha256').update(s).digest('hex')
  const future = Date.now() + 3600_000
  const seed = [1, 2]
    .map(
      (n) => `INSERT INTO user (id, name, email, email_verified) VALUES ('${prefix}_u${n}', 'User ${n}', '${prefix}-${n}@example.com', 1);
INSERT INTO brand (id, owner_user_id, name) VALUES ('${prefix}_b${n}', '${prefix}_u${n}', 'Brand ${n}');
INSERT INTO mcp_oauth_grant (id, user_id, client_id, redirect_host, scope, resource, access_token_hash, access_expires_at, refresh_token_hash, refresh_expires_at) VALUES
  ('${prefix}_g${n}', '${prefix}_u${n}', '${prefix}_client', '127.0.0.1:9999', 'mcp', '${mcpUrl}', '${sha(tokens[n - 1])}', ${future}, '${sha(tokens[n - 1])}r', ${future});`,
    )
    .join('\n')
  const client = `INSERT INTO mcp_oauth_client (id, name, redirect_uris) VALUES ('${prefix}_client', 'Verify', '["http://127.0.0.1:9999/cb"]');`
  execFileSync('npx', ['wrangler', 'd1', 'execute', 'DB', '--local', '--persist-to', stateDir, '--command', `${client}\n${seed}`], { stdio: 'ignore' })
  const fakeAi = await startFakeAi()
  let log = ''
  const server = spawn('npx', ['vite', 'dev', '--port', port, '--strictPort'], { stdio: ['ignore', 'pipe', 'pipe'], detached: true, env: { ...process.env, GLENDY_LOCAL_BINDINGS: '1', VERIFY_STATE: stateDir } })
  for (const s of [server.stdout, server.stderr]) s.on('data', (d: Buffer) => (log += d))
  for (let i = 0; i < 200 && !(await fetch(`${base}/`).then((r) => r.ok, () => false)); i++) await new Promise((r) => setTimeout(r, 300))

  const rpc = async (user: 1 | 2, method: string, params?: object): Promise<Rpc> => {
    const res = await fetch(mcpUrl, { method: 'POST', headers: { authorization: `Bearer ${tokens[user - 1]}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })
    if (!res.ok) throw new Error(`${method}: HTTP ${res.status}`)
    return (await res.json()) as Rpc
  }
  /** A tools/call as user 1 (or `user`), answering its structuredContent with the images beside it. */
  const call = async (name: string, args: object, user: 1 | 2 = 1) => {
    const { result, error } = await rpc(user, 'tools/call', { name, arguments: args })
    if (error) throw new Error(`${name}: JSON-RPC ${error.code} ${error.message}`)
    const out = { ...result?.structuredContent, isError: result?.isError === true, images: (result?.content ?? []).filter((c) => c.type === 'image') }
    console.log(`tools/call ${name} -> ${JSON.stringify({ ...out, images: out.images.length }).slice(0, 300)}`)
    return out as Record<string, unknown> & { isError: boolean; images: { data?: string; mimeType?: string }[] }
  }
  const stop = () => {
    if (server.pid) try { process.kill(-server.pid, 'SIGTERM') } catch { /* already stopped */ }
    fakeAi.close()
    restoreDevVarsAfterVerify()
  }
  return { base, mcpUrl, stateDir, rpc, call, stop, log: () => log }
}
