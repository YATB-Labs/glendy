// Renders public/og-image.png (1200x630) from the mascot and siteConfig copy in installed Chrome.
// Rerun after changing the name or tagline in src/lib/site.ts.
// Usage: npm run og:image
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright-core'
import { siteConfig } from '../src/lib/site.ts'

const mascot = readFileSync('public/brand/glendy-1024.png').toString('base64')
const escape = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)

const html = `<!doctype html>
<html><head><style>
  * { margin: 0; box-sizing: border-box; }
  body {
    width: 1200px; height: 630px; overflow: hidden; position: relative;
    background: #FAFAF7; color: #111111;
    font-family: ui-rounded, -apple-system, "SF Pro Rounded", system-ui, sans-serif;
  }
  .glow { position: absolute; right: -120px; top: -80px; width: 760px; height: 760px; border-radius: 50%;
    background: radial-gradient(circle, rgba(84,140,255,0.18), rgba(84,140,255,0) 68%); }
  .mascot { position: absolute; right: 60px; top: 85px; width: 470px; height: 470px; transform: rotate(-6deg); }
  .copy { position: absolute; left: 88px; top: 0; bottom: 0; width: 600px;
    display: flex; flex-direction: column; justify-content: center; }
  h1 { font-size: 132px; font-weight: 800; letter-spacing: -0.04em; line-height: 1; }
  p { margin-top: 28px; font-size: 40px; font-weight: 500; line-height: 1.25; color: #3F3F46; }
  .url { position: absolute; left: 88px; bottom: 64px; font-size: 26px; font-weight: 700; color: #548CFF; }
  .bar { position: absolute; left: 0; right: 0; bottom: 0; height: 14px; background: #548CFF; }
</style></head><body>
  <div class="glow"></div>
  <img class="mascot" src="data:image/png;base64,${mascot}" />
  <div class="copy">
    <h1>${escape(siteConfig.name)}</h1>
    <p>${escape(siteConfig.tagline)}</p>
  </div>
  <div class="url">${escape(new URL(siteConfig.url).host)}</div>
  <div class="bar"></div>
</body></html>`

const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 })
  await page.setContent(html, { waitUntil: 'load' })
  await page.screenshot({ path: 'public/og-image.png', type: 'png' })
  console.log('wrote public/og-image.png')
} finally {
  await browser.close()
}
