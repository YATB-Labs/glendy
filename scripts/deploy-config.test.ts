import { readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { describe, expect, it } from 'vitest'
import { unstable_readConfig } from 'wrangler'
import { applyDeployEnv, DEPLOY_VALUES, type WorkerConfig } from './deploy-config.ts'
import { OPTIONAL_SECRETS } from './optional-secrets.ts'

const root = new URL('../', import.meta.url)
const config = () => unstable_readConfig({ config: new URL('wrangler.jsonc', root).pathname }, { hideWarnings: true }) as WorkerConfig

const env = {
  GLENDY_DEPLOY: '1',
  CLOUDFLARE_ACCOUNT_ID: 'acct',
  D1_DATABASE_ID: 'db-id',
  VITE_PUBLIC_SITE_URL: 'https://studio.example.com',
  VITE_PUBLIC_COMPANY: 'Example',
  VITE_PUBLIC_CONTACT_EMAIL: 'hi@example.com',
  META_INSTAGRAM_CONFIG_ID: '1',
  META_INSTAGRAM_VIEW_CONFIG_ID: '',
  META_INSTAGRAM_VIEW_COMMENTS_CONFIG_ID: '',
  META_INSTAGRAM_VIEW_PUBLISH_COMMENTS_CONFIG_ID: '',
  META_PAGES_CONFIG_ID: '',
  VITE_PUBLIC_SUPPORT_EMAIL: '',
  VITE_PUBLIC_SUPPORT_BOOKING_URL: '',
}
const applied = (over: Record<string, string | undefined> = {}) => {
  const c = config()
  applyDeployEnv(c, { ...env, ...over })
  return c
}

describe('applyDeployEnv', () => {
  it("puts the deployment's account, database, domain and vars in the config", () => {
    const c = applied({ TIKTOK_PUBLISH_ENABLED: 'false' })
    expect(c).toMatchObject({ account_id: 'acct', workers_dev: false, routes: [{ pattern: 'studio.example.com', custom_domain: true }] })
    expect(c.d1_databases).toEqual([expect.objectContaining({ binding: 'DB', database_id: 'db-id' })])
    expect(c.vars).toMatchObject({ AI_GATEWAY_ACCOUNT_ID: 'acct', META_INSTAGRAM_CONFIG_ID: '1', TIKTOK_PUBLISH_ENABLED: 'false', BILLING_ENABLED: 'false' })
  })

  it('binds the KV namespace it names, or leaves it for Wrangler to make', () => {
    const id = '0123456789abcdef0123456789abcdef'
    expect(applied({ KV_NAMESPACE_ID: id }).kv_namespaces).toEqual([{ binding: 'KV', id }])
    for (const unset of [undefined, '']) expect(applied({ KV_NAMESPACE_ID: unset }).kv_namespaces).toEqual([{ binding: 'KV' }])
    for (const bad of ['glendy-open-metrics', id.slice(1), `${id}0`, `${id.slice(1)}g`]) expect(() => applied({ KV_NAMESPACE_ID: bad })).toThrow('KV_NAMESPACE_ID')
  })

  it('serves a workers.dev address with no route', () => {
    expect(applied({ VITE_PUBLIC_SITE_URL: 'https://glendy.me.workers.dev' })).toMatchObject({ workers_dev: true, routes: [] })
  })

  it('refuses a deploy that names no value, in Workers Builds and npm run deploy alike', () => {
    for (const flag of [{ WORKERS_CI: '1' }, { GLENDY_DEPLOY: '1' }]) {
      expect(() => applyDeployEnv(config(), flag)).toThrow(DEPLOY_VALUES.join(', '))
    }
  })

  it('lets a feature be off only when its value is there and empty', () => {
    expect(() => applied()).not.toThrow()
    expect(() => applied({ META_PAGES_CONFIG_ID: undefined })).toThrow('META_PAGES_CONFIG_ID')
    expect(() => applied({ D1_DATABASE_ID: ' ' })).toThrow('D1_DATABASE_ID')
  })

  it('publishes metrics only from a real date', () => {
    for (const bad of ['2027-02-30', '2027-1-5', 'tomorrow']) {
      expect(() => applied({ VITE_PUBLIC_OPEN_METRICS_SINCE: bad })).toThrow('YYYY-MM-DD')
    }
    for (const fine of ['2027-01-05', '', undefined]) expect(() => applied({ VITE_PUBLIC_OPEN_METRICS_SINCE: fine })).not.toThrow()
  })

  it.each(['http://studio.example.com', 'https://studio.example.com/', 'https://studio.example.com/app', 'studio.example.com'])('refuses the site URL %s', (url) => {
    expect(() => applied({ VITE_PUBLIC_SITE_URL: url })).toThrow()
  })

  it('needs no values for a build that is not a deploy', () => {
    const c = config()
    applyDeployEnv(c, {})
    expect(c.account_id).toBeUndefined()
    expect(c.vars?.AI_GATEWAY_ACCOUNT_ID).toBe('')
  })
})

describe('the committed templates', () => {
  const keys = (file: string) => Object.keys(parseEnv(readFileSync(new URL(file, root), 'utf8')))

  it('.env.example names every value a deploy needs', () => {
    expect(keys('.env.example')).toEqual(expect.arrayContaining(DEPLOY_VALUES))
  })

  it('.dev.vars.example names only required secrets, optional secrets and vars', () => {
    const c = config() as WorkerConfig & { secrets?: { required?: string[] } }
    const known = new Set([...(c.secrets?.required ?? []), ...OPTIONAL_SECRETS, ...Object.keys(c.vars ?? {})])
    expect(keys('.dev.vars.example').filter((k) => !known.has(k))).toEqual([])
  })
})
