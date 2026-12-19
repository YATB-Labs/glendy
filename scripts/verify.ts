// The one entry point for verification. Picks features from the map in .claude/skills/verify/features/ (scripts/verify-plan.ts),
// runs each step their `run:` lists name, and prints one PASS or FAIL line per step. Exit 0 when every step passed.
// Usage: npm run verify [-- --feature <id>[,<id>]] [-- --all] [-- --base <ref>] [-- --list] [-- --json] [-- --keep]
//   --feature  run these features (repeatable); default: the features the branch touched since --base
//   --all      run every feature
//   --base     compare against this ref (default: the merge base with origin/HEAD, else origin/main)
//   --list     print the plan and run nothing
//   --json     keep each step's output in its log only, and write summary.json beside the logs
//   other flags pass through to verify:flow (for example --keep)
// Logs and summary.json go to $TMPDIR/glendy-verify/<timestamp>/ (VERIFY_EVIDENCE=<dir> to choose).
// `npm run verify:affected` is this script.
import { execFileSync, spawn } from 'node:child_process'
import { createWriteStream, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, matchesGlob } from 'node:path'
import { countChecks, evidenceIn, failedCheck, FLOW, loadMap, MAP, plan, touches, type Step } from './verify-plan.ts'

// Changes that need no run: docs, unit tests (npm test covers them), the verify skill's prose, generated route types,
// the recording scripts and this runner.
const QUIET = ['docs/**', '**/*.md', '**/*.test.ts', '**/*.test.tsx', 'src/routeTree.gen.ts', '.claude/**', '.github/**', '.gitignore', 'scripts/record-*.ts', 'scripts/verify.ts', 'scripts/verify-plan.ts']

const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim()

const argv = process.argv.slice(2)
const valueOf = (flag: string) => argv.flatMap((a, i) => (a === flag && argv[i + 1] ? argv[i + 1].split(',') : []))
const OWN = new Set(['--feature', '--base', '--list', '--json', '--all'])
const passThrough = argv.filter((a, i) => !OWN.has(a) && !['--feature', '--base'].includes(argv[i - 1]))
const json = argv.includes('--json')

const { shared, features } = loadMap()
let steps: Step[]
const wanted = valueOf('--feature')
if (argv.includes('--all')) steps = plan(features, true)
else if (wanted.length) {
  const unknown = wanted.filter((id) => !features.some((f) => f.id === id))
  if (unknown.length) {
    console.error(`unknown feature ${unknown.join(', ')}; ids: ${features.map((f) => f.id).join(', ')}`)
    process.exit(2)
  }
  steps = plan(features.filter((f) => wanted.includes(f.id)), false)
} else {
  const base =
    valueOf('--base')[0] ??
    git('merge-base', (() => { try { return git('rev-parse', '--abbrev-ref', 'origin/HEAD') } catch { return 'origin/main' } })(), 'HEAD')
  const changed = [
    ...new Set([...git('diff', '--name-only', `${base}...HEAD`).split('\n'), ...git('diff', '--name-only', 'HEAD').split('\n'), ...git('ls-files', '--others', '--exclude-standard').split('\n')]),
  ]
    .filter((f) => f && !QUIET.some((q) => matchesGlob(f, q)))
    .sort()
  const everything = changed.filter((f) => touches(shared.paths, f))
  const hits = features.map((f) => ({ ...f, files: changed.filter((c) => touches(f.paths, c)) })).filter((f) => f.files.length)
  const unmapped = changed.filter((c) => existsSync(c) && !touches(shared.paths, c) && !hits.some((h) => h.files.includes(c)))
  console.log(`Changed since ${base.slice(0, 12)}, leaving out docs and unit tests: ${changed.length} files`)
  if (everything.length) console.log(`  shared (runs all of verify:flow): ${everything.join(', ')}`)
  for (const f of hits) console.log(`  ${f.id}: ${f.files.join(', ')}`)
  if (unmapped.length) console.log(`  in no feature (map it in ${MAP} if it is user-facing): ${unmapped.join(', ')}`)
  steps = plan(hits, everything.length > 0)
}

console.log(`\nPlan:${steps.length ? steps.map((s) => `\n  ${s.manual ? `${s.features[0]}: ${s.command}` : s.command}`).join('') : ' nothing to run'}`)
if (argv.includes('--list')) process.exit(0)

const evidence = process.env.VERIFY_EVIDENCE ?? join(process.env.TMPDIR ?? tmpdir(), 'glendy-verify', new Date().toISOString().replace(/[:.]/g, '-'))
mkdirSync(evidence, { recursive: true })

type Result = { features: string[]; command: string; status: 'pass' | 'fail' | 'manual'; checks: number; failed: string | null; evidence: string[]; seconds: number }

/** Runs one step, its output into its log (and the terminal unless --json), and reads the log into a result. */
function run(step: Step): Promise<Result> {
  const extra = step.command.startsWith(FLOW) && passThrough.length ? `${step.command.includes(' -- ') ? ' ' : ' -- '}${passThrough.join(' ')}` : ''
  const command = step.command + extra
  const log = join(evidence, `${command.replace(/[^\w.-]+/g, '-').replace(/^-|-$/g, '').slice(0, 80)}.log`)
  const out = createWriteStream(log)
  let output = ''
  const started = performance.now()
  if (!json) console.log(`\n$ ${command}`)
  const child = spawn(command, { shell: true, stdio: ['inherit', 'pipe', 'pipe'], env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' } })
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', (chunk: Buffer) => {
      output += chunk
      out.write(chunk)
      if (!json) process.stdout.write(chunk)
    })
  }
  return new Promise((resolve) => {
    child.on('close', (code) => {
      out.end()
      const ok = code === 0
      resolve({
        features: step.features,
        command,
        status: ok ? 'pass' : 'fail',
        checks: countChecks(output),
        failed: ok ? null : failedCheck(output),
        evidence: [log, ...evidenceIn(output), ...(process.env.VERIFY_SHOTS ? [process.env.VERIFY_SHOTS] : [])],
        seconds: Math.round((performance.now() - started) / 100) / 10,
      })
    })
  })
}

const started = performance.now()
const results: Result[] = []
for (const step of steps) {
  if (step.manual) {
    results.push({ features: step.features, command: step.command, status: 'manual', checks: 0, failed: null, evidence: [`${MAP}/${step.features[0]}.md`], seconds: 0 })
    continue
  }
  const r = await run(step)
  results.push(r)
  console.log(`${r.status === 'pass' ? 'PASS' : 'FAIL'} ${r.features.join(',')}: ${r.command} (${r.checks} checks, ${r.seconds}s)${r.failed ? `\n  failed: ${r.failed}` : ''}\n  log: ${r.evidence[0]}`)
}
for (const r of results.filter((r) => r.status === 'manual')) console.log(`MANUAL ${r.features[0]}: ${r.command.replace(/^manual:\s*/, '')} (${r.evidence[0]})`)

const ok = results.every((r) => r.status !== 'fail')
const summary = { ok, seconds: Math.round((performance.now() - started) / 1000), evidence, results }
if (json) {
  writeFileSync(join(evidence, 'summary.json'), `${JSON.stringify(summary)}\n`)
  console.log(`summary: ${join(evidence, 'summary.json')}`)
}
console.log(`${ok ? 'PASS' : 'FAIL'}: ${results.filter((r) => r.status === 'pass').length}/${results.filter((r) => r.status !== 'manual').length} steps`)
process.exit(ok ? 0 : 1)
