// The scripts run in plain Node, which resolves a TypeScript import only by its full file name, unlike Vite. Every src
// module a script loads must resolve that way, or the script crashes before it starts (verify:flow did on src/lib/fonts).
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

const scripts = readdirSync('scripts').filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
const modules = [...new Set(scripts.flatMap((f) => [...readFileSync(`scripts/${f}`, 'utf8').matchAll(/^(?:import|export) (?!type )[^'\n]*from '\.\.\/(src\/[^']+)'/gm)].map((m) => `./${m[1]}`)))]

it('finds the src modules the scripts load', () => expect(modules).toContain('./src/lib/carousel-doc.ts'))

it.each(modules)('%s loads in plain Node', (module) => {
  // Node 24 resolves the #/ alias and Node 22 (.nvmrc, and the build that deploys) doesn't, so refuse it on both.
  const code = `import { registerHooks } from 'node:module'
    registerHooks({ resolve: (name, context, next) => { if (name.startsWith('#/')) throw new Error('Node 22 cannot resolve ' + name); return next(name, context) } })
    await import(${JSON.stringify(module)}${module.endsWith('.json') ? ", { with: { type: 'json' } }" : ''})`
  execFileSync(process.execPath, ['--input-type=module', '-e', code], { stdio: 'pipe' })
})
