// The feature map behind `npm run verify` (scripts/verify.ts): each file in .claude/skills/verify/features/ lists its
// source `paths:` and the `run:` commands that verify it. A path in the README's own `paths:` touches every feature,
// so it runs all of verify:flow. Also reads a run's output into a check count and the check that failed.
import { readdirSync, readFileSync } from 'node:fs'
import { join, matchesGlob } from 'node:path'
import { stripVTControlCharacters } from 'node:util'

export const MAP = '.claude/skills/verify/features'
export const FLOW = 'npm run verify:flow'
const FLOW_FEATURES = `${FLOW} -- --features `

export type Feature = { id: string; paths: string[]; run: string[] }
/** One command to run, and the features it verifies. `manual` is a journey only a person can do. */
export type Step = { features: string[]; command: string; manual: boolean }

/** The `paths:` and `run:` lists of a feature file's frontmatter. */
export function parse(id: string, text: string): Feature {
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

/** The README's shared paths, and every feature file. */
export function loadMap(dir = MAP) {
  const shared = parse('README', readFileSync(join(dir, 'README.md'), 'utf8'))
  const features = readdirSync(dir)
    .filter((f) => f.endsWith('.md') && f !== 'README.md')
    .sort()
    .map((f) => parse(f.slice(0, -3), readFileSync(join(dir, f), 'utf8')))
  return { shared, features }
}

/** Whether a file matches the globs: it matches one and no `!` glob after excludes it. */
export function touches(globs: string[], file: string) {
  let hit = false
  for (const glob of globs) {
    if (glob.startsWith('!')) hit &&= !matchesGlob(file, glob.slice(1))
    else hit ||= matchesGlob(file, glob)
  }
  return hit
}

/**
 * The steps for these features: their verify:flow features merged into one run (all of verify:flow when `wholeFlow`),
 * every other command once, and `manual:` entries last.
 */
export function plan(features: Feature[], wholeFlow: boolean): Step[] {
  const flow = new Map<string, string[]>()
  const commands = new Map<string, string[]>()
  const manual: Step[] = []
  for (const f of features) {
    for (const run of f.run) {
      if (run.startsWith('manual')) manual.push({ features: [f.id], command: run, manual: true })
      else if (run.startsWith(FLOW_FEATURES)) for (const x of run.slice(FLOW_FEATURES.length).split(',')) flow.set(x, [...(flow.get(x) ?? []), f.id])
      else if (run === FLOW) wholeFlow = true
      else commands.set(run, [...(commands.get(run) ?? []), f.id])
    }
  }
  const flowStep: Step[] = wholeFlow
    ? [{ features: ['all'], command: FLOW, manual: false }]
    : flow.size
      ? [{ features: [...new Set([...flow.values()].flat())].sort(), command: `${FLOW_FEATURES}${[...flow.keys()].sort().join(',')}`, manual: false }]
      : []
  return [...flowStep, ...[...commands].map(([command, ids]) => ({ features: ids, command, manual: false })), ...manual]
}

/** How many checks a run passed: its own total when it prints one, else its `✓` and `PASS <check>` lines. */
export function countChecks(output: string) {
  const text = stripVTControlCharacters(output)
  const total = [...text.matchAll(/\b(\d+) (?:checks\b|passed\b)/g)].at(-1)?.[1]
  return total ? Number(total) : text.split('\n').filter((l) => /^\s*(✓|PASS) /.test(l)).length
}

/** The check a failed run stopped at, with its expected and actual lines, in one line. */
export function failedCheck(output: string) {
  const lines = stripVTControlCharacters(output).split('\n')
  // The tsconfig lib predates Array.findLastIndex.
  const find = (re: RegExp) => lines.length - 1 - [...lines].reverse().findIndex((l) => re.test(l))
  let at = find(/^FAIL after \d+ passing checks:/)
  if (at < lines.length) at++
  else at = [find(/^\s*FAIL\b(?! after)/), find(/^\s*(?:\w*Error|AssertionError)\b:? /)].find((i) => i < lines.length) ?? find(/\S/)
  if (at >= lines.length) return null
  const detail = lines.slice(at + 1, at + 3).filter((l) => /^\s+(expected|actual|received):/i.test(l))
  return [lines[at], ...detail].map((l) => l.trim()).join(' | ').slice(0, 400)
}

/** Paths a run names as where its media or screenshots went. */
export function evidenceIn(output: string) {
  return [...stripVTControlCharacters(output).matchAll(/\b(?:[Mm]edia|screenshots?) (?:in|to) (\/\S+?)[).,]?$/gm)].map((m) => m[1])
}
