// What differs between two deployments of glendy: the Cloudflare account, the database, the domain and the Meta login
// configurations. wrangler.jsonc holds none of them. They come from the environment (Workers Builds variables, or
// .env.production.local, see .env.example), and vite.config.ts lays them over wrangler.jsonc in the config that `vite build` emits
// and `wrangler deploy` reads, dist/server/wrangler.json.
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseEnv } from 'node:util'
import { loadEnv } from 'vite'
import { z } from 'zod'

/** A deploy without one of these would target nothing, or publish pages that name someone else. */
const REQUIRED = ['CLOUDFLARE_ACCOUNT_ID', 'D1_DATABASE_ID', 'VITE_PUBLIC_SITE_URL', 'VITE_PUBLIC_COMPANY', 'VITE_PUBLIC_CONTACT_EMAIL'] as const

/** Empty turns the feature off. A deploy still has to name each one, so that none goes off by being forgotten. */
const MAY_BE_EMPTY = [
  'META_INSTAGRAM_CONFIG_ID',
  'META_INSTAGRAM_VIEW_CONFIG_ID',
  'META_INSTAGRAM_VIEW_COMMENTS_CONFIG_ID',
  'META_INSTAGRAM_VIEW_PUBLISH_COMMENTS_CONFIG_ID',
  'META_PAGES_CONFIG_ID',
  'VITE_PUBLIC_SUPPORT_EMAIL',
  'VITE_PUBLIC_SUPPORT_BOOKING_URL',
] as const

export const DEPLOY_VALUES = [...REQUIRED, ...MAY_BE_EMPTY]

type Env = Record<string, string | undefined>

/**
 * The shell's variables over .env.production.local and Vite's other env files, in dev too. Throws when the shell and the
 * file name different accounts: a stale export would send a deploy or its secrets to the wrong one.
 */
export function deployEnv(cwd = process.cwd()): Env {
  const env = loadEnv('production', cwd, '')
  const file = join(cwd, '.env.production.local')
  const inFile = existsSync(file) ? parseEnv(readFileSync(file, 'utf8')).CLOUDFLARE_ACCOUNT_ID : undefined
  if (inFile && env.CLOUDFLARE_ACCOUNT_ID && inFile !== env.CLOUDFLARE_ACCOUNT_ID) {
    throw new Error('CLOUDFLARE_ACCOUNT_ID in your shell differs from the one in .env.production.local. Unset it, or correct the file.')
  }
  return env
}

/** What `wrangler d1 execute DB` needs to reach the deployed database, which wrangler.jsonc doesn't name. The caller deletes `dir`. */
export function remoteD1Config(): { dir: string; args: string[] } {
  const { CLOUDFLARE_ACCOUNT_ID: account_id, D1_DATABASE_ID: database_id } = deployEnv()
  if (!account_id || !database_id) throw new Error('Set CLOUDFLARE_ACCOUNT_ID and D1_DATABASE_ID in .env.production.local. See .env.example.')
  const dir = mkdtempSync(join(tmpdir(), 'glendy-d1-'))
  const config = join(dir, 'wrangler.json')
  writeFileSync(config, JSON.stringify({ name: 'glendy', account_id, d1_databases: [{ binding: 'DB', database_name: 'glendy-db', database_id }] }))
  return { dir, args: ['--remote', '--config', config] }
}

export interface WorkerConfig {
  account_id?: string
  workers_dev?: boolean
  routes?: unknown[]
  d1_databases?: { binding: string; database_id?: string }[]
  kv_namespaces?: { binding: string; id?: string }[]
  vars?: Record<string, unknown>
}

/** Workers Builds, or `npm run deploy`. Any other build, such as `npm run check`, needs no deployment values. */
export const isDeploy = (env: Env) => env.WORKERS_CI === '1' || env.GLENDY_DEPLOY === '1'

/** Lays the deployment's values over wrangler.jsonc's config, in place. Throws when a deploy lacks one. */
export function applyDeployEnv(config: WorkerConfig, env: Env): void {
  if (isDeploy(env)) {
    const missing = [...REQUIRED.filter((k) => !env[k]?.trim()), ...MAY_BE_EMPTY.filter((k) => env[k] === undefined)]
    if (missing.length) {
      throw new Error(`Not deploying: set ${missing.join(', ')} in .env.production.local, or in Workers Builds under Build variables. See .env.example and SELF_HOSTING.md.`)
    }
    const since = env.VITE_PUBLIC_OPEN_METRICS_SINCE
    if (since && !z.iso.date().safeParse(since).success) throw new Error(`VITE_PUBLIC_OPEN_METRICS_SINCE must be a date as YYYY-MM-DD, not ${since}`)
  }

  const { CLOUDFLARE_ACCOUNT_ID: account, D1_DATABASE_ID: databaseId, KV_NAMESPACE_ID: namespaceId, VITE_PUBLIC_SITE_URL: siteUrl } = env
  const vars = (config.vars ??= {})
  for (const name of Object.keys(vars)) if (env[name] !== undefined) vars[name] = env[name]
  if (account) {
    config.account_id = account
    vars.AI_GATEWAY_ACCOUNT_ID = account
  }
  const db = config.d1_databases?.find((d) => d.binding === 'DB')
  if (db && databaseId) db.database_id = databaseId
  const kv = config.kv_namespaces?.find((k) => k.binding === 'KV')
  if (kv && namespaceId) {
    if (!/^[0-9a-f]{32}$/.test(namespaceId)) throw new Error(`KV_NAMESPACE_ID must be a KV namespace id, 32 hex characters, not ${namespaceId}`)
    kv.id = namespaceId
  }
  if (siteUrl) {
    const url = new URL(siteUrl)
    if (url.protocol !== 'https:' || url.origin !== siteUrl) throw new Error(`VITE_PUBLIC_SITE_URL must be an https origin with no path or trailing slash, not ${siteUrl}`)
    // Sign-in accepts one origin (BETTER_AUTH_URL), so the Worker answers on this host alone.
    const workersDev = url.hostname.endsWith('.workers.dev')
    config.workers_dev = workersDev
    config.routes = workersDev ? [] : [{ pattern: url.hostname, custom_domain: true }]
  }
}
