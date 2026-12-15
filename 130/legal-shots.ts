// Screenshots the opening of /privacy and /terms (local "after" and live glendy.ai "before"), and checks the new text.
// Usage: node legal-shots.ts <outDir>   (run from the repo so playwright resolves)
import { chromium } from 'playwright-core'

const out = process.argv[2]
const local = 'http://localhost:3100'
const expected = {
  privacy: 'In this Privacy Policy, "we", "us" and "our" refer to YK Labs LLC, the company that runs Glendy AI ("glendy"), the app at glendy.ai.',
  terms:
    'These Terms of Service ("Terms") are an agreement between you and YK Labs LLC, the company that runs Glendy AI ("glendy"), the app at glendy.ai (the "Service"). In these Terms, "we", "us" and "our" refer to YK Labs LLC.',
}
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
let failed = false
for (const doc of ['privacy', 'terms'] as const) {
  for (const [label, base] of [['after', local], ['before', 'https://glendy.ai']] as const) {
    await page.goto(`${base}/${doc}`, { waitUntil: 'networkidle' })
    const opening = (await page.locator('main section p').first().innerText()).replace(/\s+/g, ' ')
    console.log(`${doc} ${label}: ${opening.slice(0, 260)}`)
    if (label === 'after') {
      const ok = opening.startsWith(expected[doc])
      failed ||= !ok
      console.log(ok ? `  ✓ ${doc} opens with the app name and the we/us/our definition` : `  ✗ ${doc} opening text differs`)
    }
    await page.screenshot({ path: `${out}/${doc}-${label}.png` })
  }
}
await browser.close()
process.exit(failed ? 1 : 0)
