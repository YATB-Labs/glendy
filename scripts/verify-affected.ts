// Runs the verification for the features a branch touched, from the `paths:` and `run:` frontmatter of each file in
// .claude/skills/verify/features/. A path in the README's own `paths:` touches every feature, so it runs all of
// verify:flow. The verify:flow features merge into one run; other commands run once each; `manual:` entries are listed.
// Usage: npm run verify:affected [-- --base origin/main] [-- --list] [-- --keep]
//   --base   compare against this ref (default: the merge base with origin/HEAD, else origin/main)
//   --list   print the plan and run nothing
//   other flags pass through to verify:flow (for example --keep)
import { execFileSync, spawnSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { join, matchesGlob } from 'node:path'

const MAP = '.claude/skills/verify/features'
const FLOW = 'npm run verify:flow -- --features '
// Changes that need no run: docs, unit tests (npm test covers them), the verify skill's prose, generated route types,
// the recording scripts and this one.
const QUIET = ['docs/**', '**/*.md', '**/*.test.ts', '**/*.test.tsx', 'src/routeTree.gen.ts', '.claude/**', '.github/**', '.gitignore', 'scripts/record-*.ts', 'scripts/verify-affected.ts']

type Feature = { id: string; paths: string[]; run: string[] }

/** The `paths:` and `run:` lists of a feature file's frontmatter. */
function parse(id: string, text: string): Feature {
  const front = /^---\n([\s\S]*?)\n---/.exec(text)?.[1] ?? ''
  const lists: Record<string, string[]> = {}
  let key = ''
  for (const line of front.split('\n')) {
    const item = /^\s+- (.*)$/.exec(line)
    if (item && key) lists[key].push(item[1].replace(/^'(.*)'$/, '$1'))
    else if (/^(\w+):\s*$/.test(line)) lists[(key = line.slice(0, -1).trim())] = []
  }
  return { id, paths: lists.paths ?? [], run: lists.run ?? [] }
}

/** Whether a file matches the globs: it matches one and no `!` glob after excludes it. */
function touches(globs: string[], file: string) {
  let hit = false
  for (const glob of globs) {
    if (glob.startsWith('!')) hit &&= !matchesGlob(file, glob.slice(1))
    else hit ||= matchesGlob(file, glob)
  }
  return hit
}

function git(...args: string[]) {
  return execFileSync('git', args, { encoding: 'utf8' }).trim()
}

const argv = process.argv.slice(2)
const baseAt = argv.indexOf('--base')
const base = baseAt >= 0 ? argv[baseAt + 1] : (() => {
  const head = (() => { try { return git('rev-parse', '--abbrev-ref', 'origin/HEAD') } catch { return 'origin/main' } })()
  return git('merge-base', head, 'HEAD')
})()
const list = argv.includes('--list')
const passThrough = argv.filter((a, i) => a !== '--list' && (baseAt < 0 || (i !== baseAt && i !== baseAt + 1)))

const changed = [...new Set([
  ...git('diff', '--name-only', `${base}...HEAD`).split('\n'),
  ...git('diff', '--name-only', 'HEAD').split('\n'),
  ...git('ls-files', '--others', '--exclude-standard').split('\n'),
].filter((f) => f && !QUIET.some((q) => matchesGlob(f, q))))].sort()

const shared = parse('README', readFileSync(join(MAP, 'README.md'), 'utf8'))
const features = readdirSync(MAP).filter((f) => f.endsWith('.md') && f !== 'README.md').map((f) => parse(f.slice(0, -3), readFileSync(join(MAP, f), 'utf8')))

const everything = changed.filter((f) => touches(shared.paths, f))
const hits = features.map((f) => ({ ...f, files: changed.filter((c) => touches(f.paths, c)) })).filter((f) => f.files.length)
const unmapped = changed.filter((c) => !touches(shared.paths, c) && !hits.some((h) => h.files.includes(c)))

const flowFeatures = new Set<string>()
const commands = new Set<string>()
const manual = new Set<string>()
for (const f of hits) {
  for (const run of f.run) {
    if (run.startsWith(FLOW)) run.slice(FLOW.length).split(',').forEach((x) => flowFeatures.add(x))
    else if (run.startsWith('manual')) manual.add(`${f.id}: ${MAP}/${f.id}.md`)
    else commands.add(run)
  }
}
const flow = everything.length ? 'npm run verify:flow' : flowFeatures.size ? `${FLOW}${[...flowFeatures].sort().join(',')}` : null

console.log(`Changed since ${base.slice(0, 12)}, leaving out docs and unit tests: ${changed.length} files`)
if (everything.length) console.log(`  shared (runs all of verify:flow): ${everything.join(', ')}`)
for (const f of hits) console.log(`  ${f.id}: ${f.files.join(', ')}`)
if (unmapped.length) console.log(`  in no feature (map it in ${MAP} if it is user-facing): ${unmapped.join(', ')}`)
const plan = [...(flow ? [flow] : []), ...commands]
console.log(`\nPlan:${plan.length ? plan.map((c) => `\n  ${c}`).join('') : ' nothing to run'}`)
for (const m of manual) console.log(`  by hand, ${m}`)
if (list) process.exit(0)

for (const command of plan) {
  const extra = command.startsWith('npm run verify:flow') && passThrough.length ? (command.includes(' -- ') ? ' ' : ' -- ') + passThrough.join(' ') : ''
  console.log(`\n$ ${command}${extra}`)
  const { status } = spawnSync(`${command}${extra}`, { shell: true, stdio: 'inherit' })
  if (status !== 0) process.exit(status ?? 1)
}
