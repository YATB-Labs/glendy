import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { matchesGlob } from 'node:path'
import { expect, it } from 'vitest'
import { countChecks, failedCheck, loadMap, plan, type Feature } from './verify-plan.ts'

const npmScripts = (JSON.parse(readFileSync('package.json', 'utf8')) as { scripts: Record<string, string> }).scripts
const { features } = loadMap()
// A manual journey may name the command a person runs, as `manual: npm run verify:x: why it can't run unattended`.
const runs = features.flatMap((f) => f.run.map((run) => ({ feature: f.id, run: run.replace(/^manual:\s*/, '') })))

/** The scripts/*.ts files a command runs: through `npm run <name>` and package.json, or named in it. */
const scriptsRunBy = (command: string): string[] => {
  const npm = /^npm run (?:-s )?([\w:-]*[\w-])/.exec(command)?.[1]
  return [...(npm ? (npmScripts[npm] ?? '') : command).matchAll(/scripts\/[\w.-]+\.ts/g)].map((m) => m[0])
}

it('reaches every standalone verify script from some feature file’s run: list', () => {
  const files = readdirSync('scripts').filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
  const sources = files.map((f) => readFileSync(`scripts/${f}`, 'utf8'))
  // A verify script another script imports is a module of that one; the rest run on their own. verify.ts is the runner.
  const entries = files
    .filter((f) => /^verify-.*\.ts$/.test(f) && !sources.some((s) => s.includes(`'./${f}'`)))
    .map((f) => `scripts/${f}`)
  const reached = new Set(runs.flatMap(({ run }) => scriptsRunBy(run)))
  expect(entries.filter((e) => !reached.has(e)), 'add each to the run: list of the feature it verifies in .claude/skills/verify/features/').toEqual([])
})

it('names only npm scripts that exist in every run: list', () => {
  const missing = runs.filter(({ run }) => run.startsWith('npm run') && !npmScripts[/^npm run (?:-s )?([\w:-]*[\w-])/.exec(run)![1]])
  expect(missing).toEqual([])
})

it('points every verify npm script at a file that exists', () => {
  const files = new Set(readdirSync('scripts').map((f) => `scripts/${f}`))
  const broken = Object.entries(npmScripts).filter(([name, cmd]) => name.startsWith('verify') && scriptsRunBy(cmd).some((s) => !files.has(s)))
  expect(broken).toEqual([])
})

const f = (id: string, ...run: string[]): Feature => ({ id, paths: [], run })

it('merges verify:flow features into one run, runs other commands once, and lists manual journeys last', () => {
  expect(
    plan([f('a', 'npm run verify:flow -- --features a', 'npm run verify:x', 'manual: by hand'), f('b', 'npm run verify:flow -- --features b,c', 'npm run verify:x')], false),
  ).toEqual([
    { features: ['a', 'b'], command: 'npm run verify:flow -- --features a,b,c', manual: false },
    { features: ['a', 'b'], command: 'npm run verify:x', manual: false },
    { features: ['a'], command: 'manual: by hand', manual: true },
  ])
  expect(plan([f('a', 'npm run verify:flow -- --features a')], true)[0]).toEqual({ features: ['all'], command: 'npm run verify:flow', manual: false })
})

it('reads a check count and the failing check out of each script’s own output', () => {
  expect(countChecks('  ✓ one\n  ✓ two\nPASS: 390 checks\n')).toBe(390)
  expect(countChecks('PASS one\nPASS two\nALL PASS\n')).toBe(2)
  expect(countChecks(' Test Files  1 passed (1)\n      Tests  12 passed (12)\n')).toBe(12)
  expect(countChecks('  ✓ one\n\nFAIL after 1 passing checks:\n  two\n')).toBe(1)
  expect(failedCheck('  ✓ one\n\nFAIL after 1 passing checks:\n  the month is empty\n    expected: 1\n    actual:   15\n\n--- last dev server output ---\nnoise\n')).toBe(
    'the month is empty | expected: 1 | actual:   15',
  )
  expect(failedCheck('PASS a\nFAIL get_frame answers an image\n')).toBe('FAIL get_frame answers an image')
  expect(failedCheck('file:///x.ts:3\n    throw new Error(x)\n          ^\n\nError: timed out waiting for the export\n    at y (file:///x.ts:3:9)\n')).toBe('Error: timed out waiting for the export')
})

it('gives every feature a run: list and paths: that each match a tracked file', () => {
  const tracked = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8' }).split('\n')
  const exact = new Set(tracked) // Most paths are plain files, and matchesGlob is slow.
  const stale = features.flatMap((f) => [
    ...(f.run.length ? [] : [`${f.id}: no run:`]),
    ...(f.paths.length ? [] : [`${f.id}: no paths:`]),
    ...f.paths.filter((p) => !p.startsWith('!') && !exact.has(p) && !tracked.some((t) => matchesGlob(t, p))).map((p) => `${f.id}: ${p}`),
  ])
  expect(stale, 'fix or drop each in .claude/skills/verify/features/').toEqual([])
})
