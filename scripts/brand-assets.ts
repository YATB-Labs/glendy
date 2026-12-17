// Draws every static brand file in public/ from the mascot geometry in src/lib/mascot.ts, in installed Chrome:
// favicons, favicon.ico, the touch and Android icons, and the 1200x630 og-image.png with siteConfig copy.
// First it checks the geometry still traces public/brand/glendy-1024.png, the source art, and stops if it drifted.
// Rerun after changing the geometry, the brand color, or the name or tagline in src/lib/site.ts.
// Usage: npm run brand:assets
import { readFileSync, writeFileSync } from 'node:fs'
import { chromium, type Page } from 'playwright-core'
import { ANIMATIONS, mascotSvg } from '../src/lib/mascot.ts'
import { siteConfig } from '../src/lib/site.ts'

const brand = /--color-brand-500:\s*(#[0-9a-f]{6})/i.exec(readFileSync('src/styles.css', 'utf8'))?.[1]
if (!brand) throw new Error('src/styles.css has no hex --color-brand-500')
const ink = '#09090b' // Tailwind zinc-950, the face color GlendyMark uses
const still = ANIMATIONS.idle.still
const svg = (viewBox?: string) => mascotSvg(still, { body: brand, ink }, viewBox)
const dataUrl = (s: string) => `data:image/svg+xml;base64,${Buffer.from(s).toString('base64')}`
const escape = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)

// Favicons crop to the body like the original pack. Home-screen icons keep the art's padding.
const FAVICON_CROP = '12.7 14.1 74.7 74.7'
const FAVICON_SIZES = [16, 32, 48, 64, 128, 256]

// How much of the source art the trace must cover, as intersection over union of the body and of the face ink.
const MIN_BODY_IOU = 0.985
const MIN_FACE_IOU = 0.9

async function checkTrace(page: Page) {
  const source = `data:image/png;base64,${readFileSync('public/brand/glendy-1024.png').toString('base64')}`
  const traced = dataUrl(svg())
  return page.evaluate(
    async ([source, traced]) => {
      const pixels = async (src: string) => {
        const img = new Image()
        img.src = src
        await img.decode()
        const ctx = new OffscreenCanvas(1024, 1024).getContext('2d')!
        ctx.drawImage(img, 0, 0, 1024, 1024)
        return ctx.getImageData(0, 0, 1024, 1024).data
      }
      const [a, b] = await Promise.all([pixels(source), pixels(traced)])
      const iou = (inside: (d: Uint8ClampedArray, i: number) => boolean) => {
        let both = 0
        let either = 0
        for (let i = 0; i < a.length; i += 4) {
          const [x, y] = [inside(a, i), inside(b, i)]
          both += +(x && y)
          either += +(x || y)
        }
        return both / either
      }
      const body = (d: Uint8ClampedArray, i: number) => d[i + 3] > 128
      const face = (d: Uint8ClampedArray, i: number) => d[i + 3] > 128 && d[i] + d[i + 1] + d[i + 2] < 250
      return { body: iou(body), face: iou(face) }
    },
    [source, traced] as const,
  )
}

async function png(page: Page, html: string, width: number, height: number, transparent: boolean) {
  await page.setContent(`<!doctype html><style>*{margin:0}body{width:${width}px;height:${height}px;overflow:hidden}</style>${html}`)
  return page.screenshot({ type: 'png', omitBackground: transparent, clip: { x: 0, y: 0, width, height } })
}

const icon = (page: Page, size: number, viewBox?: string) =>
  png(page, `<img src="${dataUrl(svg(viewBox))}" width="${size}" height="${size}" style="display:block">`, size, size, true)

// An ICO that wraps PNGs, which every current browser reads.
function ico(images: Array<{ size: number; data: Buffer }>) {
  const header = Buffer.alloc(6 + 16 * images.length)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(images.length, 4)
  let offset = header.length
  images.forEach(({ size, data }, i) => {
    const at = 6 + 16 * i
    header.writeUInt8(size % 256, at)
    header.writeUInt8(size % 256, at + 1)
    header.writeUInt16LE(1, at + 4)
    header.writeUInt16LE(32, at + 6)
    header.writeUInt32LE(data.length, at + 8)
    header.writeUInt32LE(offset, at + 12)
    offset += data.length
  })
  return Buffer.concat([header, ...images.map((i) => i.data)])
}

const og = `<style>
  body { position: relative; background: #FAFAF7; color: #111111;
    font-family: ui-rounded, -apple-system, "SF Pro Rounded", system-ui, sans-serif; }
  .glow { position: absolute; right: -120px; top: -80px; width: 760px; height: 760px; border-radius: 50%;
    background: radial-gradient(circle, rgba(84,140,255,0.18), rgba(84,140,255,0) 68%); }
  .mascot { position: absolute; right: 60px; top: 85px; width: 470px; height: 470px; transform: rotate(-6deg); }
  .copy { position: absolute; left: 88px; top: 0; bottom: 0; width: 600px;
    display: flex; flex-direction: column; justify-content: center; }
  h1 { font-size: 132px; font-weight: 800; letter-spacing: -0.04em; line-height: 1; }
  p { margin-top: 28px; font-size: 40px; font-weight: 500; line-height: 1.25; color: #3F3F46; }
  .url { position: absolute; left: 88px; bottom: 64px; font-size: 26px; font-weight: 700; color: ${brand}; }
  .bar { position: absolute; left: 0; right: 0; bottom: 0; height: 14px; background: ${brand}; }
</style>
<div class="glow"></div>
<img class="mascot" src="${dataUrl(svg())}" />
<div class="copy">
  <h1>${escape(siteConfig.name)}</h1>
  <p>${escape(siteConfig.tagline)}</p>
</div>
<div class="url">${escape(new URL(siteConfig.url).host)}</div>
<div class="bar"></div>`

const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 })
  const trace = await checkTrace(page)
  console.log(`trace vs source art: body IoU ${trace.body.toFixed(4)}, face IoU ${trace.face.toFixed(4)}`)
  if (trace.body < MIN_BODY_IOU || trace.face < MIN_FACE_IOU) {
    throw new Error(`The geometry no longer traces the source art (needs body ≥ ${MIN_BODY_IOU}, face ≥ ${MIN_FACE_IOU}).`)
  }

  const files: Array<[path: string, data: Buffer]> = []
  const favicons = []
  for (const size of FAVICON_SIZES) {
    const data = await icon(page, size, FAVICON_CROP)
    favicons.push({ size, data })
    files.push([`public/favicon-${size}.png`, data])
  }
  files.push(['public/favicon.ico', ico(favicons)])
  // Transparent, not white: MCP clients such as T3 Code scrape this icon first. iOS fills the corners black instead.
  files.push(['public/apple-touch-icon.png', await icon(page, 180)])
  for (const size of [192, 512]) files.push([`public/android-chrome-${size}x${size}.png`, await icon(page, size)])
  files.push(['public/og-image.png', await png(page, og, 1200, 630, false)])

  for (const [path, data] of files) {
    writeFileSync(path, data)
    console.log(`wrote ${path}`)
  }
} finally {
  await browser.close()
}
