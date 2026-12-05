import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { syncR2 } from './cloudflare-r2-sync.ts'
import { PRODUCTION_CONFIG, readWranglerConfig, YATB_ACCOUNT_ID, YATB_CONFIG, YK_LABS_ACCOUNT_ID, YK_LABS_CONFIG } from './wrangler-config.ts'

const bucketName = z.string().regex(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/)
const databaseName = z.string().regex(/^[a-z0-9][a-z0-9_-]*$/)
type SyncMode = '--dry-run' | '--apply' | '--verify'

function run(command: string, args: string[], env: NodeJS.ProcessEnv) {
  const result = spawnSync(command, args, { env, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] })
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
  const config = readWranglerConfig(YATB_CONFIG, YATB_ACCOUNT_ID)
  const db = config.d1_databases.find((item) => item.binding === 'DB')
  if (db?.database_name !== 'glendy-return' ||
      db.database_id === bindingId(sourceConfig()) ||
      db.database_id === 'f319fae2-e037-408e-be38-be4da286f095') {
    throw new Error('Use the dedicated YATB glendy-return D1 database.')
  }
  return db
}

function bindingId(config: ReturnType<typeof readWranglerConfig>) {
  const db = config.d1_databases.find((item) => item.binding === 'DB')
  if (!db) throw new Error('Missing D1 binding DB.')
  return db.database_id
}

const tableCount = z.tuple([z.object({ success: z.literal(true), results: z.tuple([z.object({ tables: z.number() })]) })])

function snapshot(config: string, account: string, file: string, local: boolean, dir: string) {
  d1(config, account, ['export', 'DB', '--output', file, '--skip-confirmation'], local, dir)
  if (!statSync(file).size) throw new Error('D1 export is empty.')
}

function targetTables(local: boolean, dir: string) {
  const result = d1(YATB_CONFIG, YATB_ACCOUNT_ID, ['execute', 'DB', '--json', '--command',
    "SELECT COUNT(*) AS tables FROM sqlite_schema WHERE type='table' AND name NOT GLOB 'sqlite_*' AND name <> '_cf_KV'"], local, dir)
  return tableCount.parse(JSON.parse(result))[0].results[0].tables
}

function importSnapshot(file: string, local: boolean, dir: string) {
  const ordered = join(dir, 'ordered.sql')
  run('python3', ['scripts/order-d1-export.py', file, ordered], process.env)
  d1(YATB_CONFIG, YATB_ACCOUNT_ID, ['execute', 'DB', '--file', ordered, '--yes'], local, dir)
}

function compareSnapshots(source: string, target: string, dir: string) {
  const patch = join(dir, 'delta.sql')
  const report = run('python3', ['-B', 'scripts/delta-d1.py', source, target, patch], process.env)
  console.log(report.trim())
  return existsSync(patch) ? patch : undefined
}

function syncD1(mode: SyncMode) {
  targetConfig()
  bindingId(sourceConfig())
  const dir = mkdtempSync(join(tmpdir(), 'glendy-d1-sync-'))
  try {
    const source = join(dir, 'source.sql')
    const target = join(dir, 'target.sql')
    snapshot(YK_LABS_CONFIG, YK_LABS_ACCOUNT_ID, source, false, dir)
    const empty = targetTables(false, dir) === 0
    if (empty) {
      console.log('YATB D1 is empty. Apply will import the complete source snapshot.')
      if (mode === '--verify') throw new Error('YATB D1 is empty.')
      if (mode === '--dry-run') {
        run('python3', ['scripts/order-d1-export.py', source, join(dir, 'ordered.sql')], process.env)
        return
      }
      importSnapshot(source, false, dir)
    } else {
      snapshot(YATB_CONFIG, YATB_ACCOUNT_ID, target, false, dir)
      const patch = compareSnapshots(source, target, dir)
      if (!patch || mode === '--dry-run') return
      if (mode === '--verify') throw new Error('D1 snapshots differ.')
      d1(YATB_CONFIG, YATB_ACCOUNT_ID, ['execute', 'DB', '--file', patch, '--yes'], false, dir)
    }

    const readBack = mkdtempSync(join(dir, 'read-back-'))
    const freshSource = join(readBack, 'source.sql')
    const freshTarget = join(readBack, 'target.sql')
    snapshot(YK_LABS_CONFIG, YK_LABS_ACCOUNT_ID, freshSource, false, readBack)
    snapshot(YATB_CONFIG, YATB_ACCOUNT_ID, freshTarget, false, readBack)
    if (compareSnapshots(freshSource, freshTarget, readBack)) {
      throw new Error('D1 changed during the copy. Re-run with the destination idle.')
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const [command, ...args] = process.argv.slice(2)
try {
  switch (command) {
    case 'config': {
      const [phase, dbName, dbId, mediaBucket] = args
      if (args.length !== 4 || (phase !== 'staging' && phase !== 'preview' && phase !== 'cutover')) {
        throw new Error('Usage: config staging|preview|cutover <D1 name> <D1 UUID> <R2 bucket>')
      }
      const base = readWranglerConfig(PRODUCTION_CONFIG, YATB_ACCOUNT_ID)
      const databaseId = z.uuid().parse(dbId)
      if (databaseId === bindingId(sourceConfig())) throw new Error('Use a D1 database in YATB.')
      writeFileSync(YATB_CONFIG, JSON.stringify({
        ...base,
        account_id: YATB_ACCOUNT_ID,
        routes: phase === 'cutover' ? base.routes : [],
        workers_dev: phase === 'preview',
        preview_urls: false,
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
      snapshot(YK_LABS_CONFIG, YK_LABS_ACCOUNT_ID, file, args[0] === '--local', dir)
      console.log(`D1 snapshot written to ${file}.`)
      break
    }
    case 'd1-import': {
      const [file, mode] = args
      if (!file || args.length !== 2 || (mode !== '--local' && mode !== '--apply')) {
        throw new Error('Usage: d1-import <SQL file> --local|--apply')
      }
      if (!statSync(file).isFile() || !statSync(file).size) throw new Error('Provide a non-empty D1 export.')
      const { database_id: id } = targetConfig()
      const local = mode === '--local'
      const dir = mkdtempSync(join(tmpdir(), 'glendy-d1-import-'))
      try {
        if (targetTables(local, dir) !== 0) throw new Error('Import requires an empty YATB D1 database.')
        importSnapshot(file, local, dir)
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
      console.log(`Imported snapshot into ${local ? 'local' : 'YATB'} D1 ${id}.`)
      break
    }
    case 'dry-run':
    case 'apply':
    case 'verify':
    case 'delta': {
      if (args.length) throw new Error(`Usage: ${command}`)
      const mode = command === 'delta' ? 'apply' : command
      targetConfig()
      // Confirm the media copy before updating D1 references to newly copied objects.
      await syncR2(mode)
      syncD1(`--${mode}`)
      break
    }
    case 'd1-sync': {
      const [mode = '--dry-run'] = args
      if (args.length > 1 || (mode !== '--dry-run' && mode !== '--apply' && mode !== '--verify')) {
        throw new Error('Usage: d1-sync [--dry-run|--apply|--verify]')
      }
      syncD1(mode)
      break
    }
    case 'r2-copy': {
      const [mode = '--dry-run'] = args
      if (args.length > 1 || (mode !== '--dry-run' && mode !== '--apply' && mode !== '--verify')) {
        throw new Error('Usage: r2-copy [--dry-run|--apply|--verify]')
      }
      await syncR2(mode === '--apply' ? 'apply' : mode === '--verify' ? 'verify' : 'dry-run')
      break
    }
    default:
      throw new Error('Usage: npm run cf:migrate -- dry-run|apply|verify|delta|config|d1-sync|r2-copy|d1-export|d1-import')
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
