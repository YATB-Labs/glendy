import { spawnSync } from 'node:child_process'
import { mkdtempSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { PRODUCTION_CONFIG, readWranglerConfig, YATB_ACCOUNT_ID, YATB_CONFIG, YK_LABS_ACCOUNT_ID, YK_LABS_CONFIG } from './wrangler-config.ts'

const bucketName = z.string().regex(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/)
const databaseName = z.string().regex(/^[a-z0-9][a-z0-9_-]*$/)

function run(command: string, args: string[], env: NodeJS.ProcessEnv) {
  const result = spawnSync(command, args, { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  if (result.error) throw new Error(`Could not run ${command} (${result.error.name}). Check that it is installed.`)
  if (result.status !== 0) throw new Error(`${command} ${args[0]} ${args[0] === 'd1' ? args[1] : ''} failed (exit ${result.status}).`.trim())
  return result.stdout
}

function d1(config: string, account: string, args: string[], local: boolean, logDir: string) {
  return run('npx', ['wrangler', 'd1', ...args, '--config', config, local ? '--local' : '--remote'], {
    ...process.env,
    CLOUDFLARE_ACCOUNT_ID: account,
    WRANGLER_SEND_METRICS: 'false',
    WRANGLER_LOG_SANITIZE: 'true',
    WRANGLER_LOG_PATH: join(logDir, 'wrangler.log'),
  })
}

function sourceConfig() {
  return readWranglerConfig(YK_LABS_CONFIG, YK_LABS_ACCOUNT_ID)
}

function targetConfig() {
  return readWranglerConfig(YATB_CONFIG, YATB_ACCOUNT_ID)
}

function bindingId(config: ReturnType<typeof readWranglerConfig>) {
  const db = config.d1_databases.find((item) => item.binding === 'DB')
  if (!db) throw new Error('Missing D1 binding DB.')
  return db.database_id
}

const [command, ...args] = process.argv.slice(2)
try {
  switch (command) {
    case 'config': {
      const [phase, dbName, dbId, mediaBucket] = args
      if (args.length !== 4 || (phase !== 'preview' && phase !== 'cutover')) {
        throw new Error('Usage: config preview|cutover <D1 name> <D1 UUID> <R2 bucket>')
      }
      const base = readWranglerConfig(PRODUCTION_CONFIG, YK_LABS_ACCOUNT_ID)
      const databaseId = z.uuid().parse(dbId)
      if (databaseId === bindingId(sourceConfig())) throw new Error('Use a D1 database in YATB.')
      writeFileSync(YATB_CONFIG, JSON.stringify({
        ...base,
        account_id: YATB_ACCOUNT_ID,
        routes: phase === 'preview' ? [] : base.routes,
        workers_dev: phase === 'preview',
        d1_databases: base.d1_databases.map((db) => db.binding === 'DB'
          ? { ...db, database_id: databaseId, database_name: databaseName.parse(dbName) }
          : db),
        r2_buckets: base.r2_buckets.map((bucket) => bucket.binding === 'MEDIA'
          ? { ...bucket, bucket_name: bucketName.parse(mediaBucket) }
          : bucket),
      }, null, 2) + '\n', { flag: 'wx' })
      console.log(`Wrote ${YATB_CONFIG} for ${phase} in YATB.`)
      break
    }
    case 'd1-export': {
      if (args.length > 1 || (args.length === 1 && args[0] !== '--local')) throw new Error('Usage: d1-export [--local]')
      bindingId(sourceConfig())
      const dir = mkdtempSync(join(tmpdir(), 'glendy-d1-export-'))
      const file = join(dir, 'glendy.sql')
      d1(YK_LABS_CONFIG, YK_LABS_ACCOUNT_ID, ['export', 'DB', '--output', file, '--skip-confirmation'], args[0] === '--local', dir)
      if (!statSync(file).size) throw new Error('D1 export is empty.')
      console.log(`D1 snapshot written to ${file}.`)
      break
    }
    case 'd1-import': {
      const [file, mode] = args
      if (!file || args.length !== 2 || (mode !== '--local' && mode !== '--apply')) {
        throw new Error('Usage: d1-import <SQL file> --local|--apply')
      }
      if (!statSync(file).isFile() || !statSync(file).size) throw new Error('Provide a non-empty D1 export.')
      const id = bindingId(targetConfig())
      if (id === bindingId(sourceConfig())) throw new Error('Use a D1 database in YATB.')
      const local = mode === '--local'
      const dir = mkdtempSync(join(tmpdir(), 'glendy-d1-import-'))
      const output = d1(YATB_CONFIG, YATB_ACCOUNT_ID, ['execute', 'DB', '--json', '--command',
        "SELECT COUNT(*) AS tables FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name <> '_cf_KV'"], local, dir)
      const emptyDatabase = z.tuple([z.object({ success: z.literal(true), results: z.tuple([z.object({ tables: z.literal(0) })]) })])
      if (!emptyDatabase.safeParse(JSON.parse(output)).success) throw new Error('Import requires an empty YATB D1 database.')
      const ordered = join(dir, 'ordered.sql')
      run('python3', ['scripts/order-d1-export.py', file, ordered], process.env)
      d1(YATB_CONFIG, YATB_ACCOUNT_ID, ['execute', 'DB', '--file', ordered, '--yes'], local, dir)
      console.log(`Imported snapshot into ${local ? 'local' : 'YATB'} D1 ${id}.`)
      break
    }
    case 'r2-copy': {
      if (args.length > 1 || (args.length === 1 && args[0] !== '--apply')) throw new Error('Usage: r2-copy [--apply]')
      const source = bucketName.parse(sourceConfig().r2_buckets.find((bucket) => bucket.binding === 'MEDIA')?.bucket_name)
      const target = bucketName.parse(targetConfig().r2_buckets.find((bucket) => bucket.binding === 'MEDIA')?.bucket_name)
      const env = { ...process.env }
      for (const key of Object.keys(env)) {
        if (key !== 'PATH') delete env[key]
      }
      for (const [remote, account] of [['YK', YK_LABS_ACCOUNT_ID], ['YATB', YATB_ACCOUNT_ID]]) {
        const prefix = `RCLONE_CONFIG_GLENDY_${remote}_`
        for (const key of ['ACCESS_KEY_ID', 'SECRET_ACCESS_KEY']) {
          const value = process.env[prefix + key]
          if (!value) throw new Error(`Set the ${remote} R2 access key and secret in the rclone remote environment.`)
          env[prefix + key] = value
        }
        env[prefix + 'TYPE'] = 's3'
        env[prefix + 'PROVIDER'] = 'Cloudflare'
        env[prefix + 'ENDPOINT'] = `https://${account}.r2.cloudflarestorage.com`
        env[prefix + 'NO_CHECK_BUCKET'] = 'true'
      }
      const from = `glendy_yk:${source}`
      const to = `glendy_yatb:${target}`
      const apply = args[0] === '--apply'
      run('rclone', ['copy', from, to, '--config', '/dev/null', '--metadata', ...(apply ? [] : ['--dry-run'])], env)
      if (apply) run('rclone', ['check', from, to, '--config', '/dev/null', '--download'], env)
      console.log(apply ? 'R2 copy passed byte and key-set verification.' : 'R2 dry run completed.')
      break
    }
    default:
      throw new Error('Usage: npm run cf:migrate -- config|d1-export|d1-import|r2-copy')
  }
} catch (error) {
  const code = error instanceof Error && 'code' in error ? error.code : undefined
  console.error(error instanceof z.ZodError || error instanceof SyntaxError
    ? 'Invalid migration arguments or config.'
    : code === 'EEXIST'
      ? `${YATB_CONFIG} already exists. Move it aside before replacing it.`
      : error instanceof Error ? error.message : 'Migration command failed.')
  process.exitCode = 1
}
