// Lists each message a language has no translation for, one "<language> <file.key>" per line. The app shows those in English.
// A report for the localization audit, not a check: it exits 0 with gaps too. The catalogs import without extensions, so Vite loads them.
import { createServer } from 'vite'

const vite = await createServer({ configFile: false, resolve: { tsconfigPaths: true }, server: { middlewareMode: true, ws: false }, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true } })
const { allGaps } = (await vite.ssrLoadModule('/src/i18n/gaps.ts')) as typeof import('../src/i18n/gaps.ts')
const gaps = await allGaps()
await vite.close()
for (const [locale, keys] of gaps) for (const key of keys) console.log(`${locale} ${key}`)
const partial = gaps.filter(([, keys]) => keys.length > 0)
console.log(partial.length ? `\nMissing, shown in English: ${partial.map(([locale, keys]) => `${locale} ${keys.length}`).join(', ')}` : `All ${gaps.length} languages are complete`)
