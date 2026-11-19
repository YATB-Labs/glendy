// Drives /dev/mascot in installed Chrome: checks that each mood moves, holds still when asked or under reduced
// motion, and that the error shake plays once. With an output dir it also records each mood as a 25 fps GIF and
// mp4 from a fake clock, so every frame lands exactly 40 ms apart. Recording needs ffmpeg.
// Usage: start `npm run dev`, then `npm run verify:mascot [-- <out-dir>]`. MASCOT_URL overrides the dev server origin.
import { mkdirSync, rmSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { chromium, type Page } from 'playwright-core'

const BASE = process.env.MASCOT_URL ?? 'http://localhost:3000'
const OUT = process.argv[2]
const errors: string[] = []
let failed = 0
const check = (ok: boolean, msg: string) => {
  console.log(`${ok ? '✓' : '✗'} ${msg}`)
  failed += +!ok
}

const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  for (const reducedMotion of ['no-preference', 'reduce'] as const) {
    const page = await browser.newPage({ reducedMotion })
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto(`${BASE}/dev/mascot`, { waitUntil: 'networkidle' })
    // Past the 900 ms error shake, so it has settled.
    await page.waitForTimeout(1500)
    const sample = () =>
      page.$$eval('[data-testid^=mood-]', (cards) =>
        cards.map((c) => {
          const svgs = c.querySelectorAll('svg')
          return { mood: c.getAttribute('data-testid'), body: svgs[0].querySelector('path')?.getAttribute('d'), still: svgs[svgs.length - 1].innerHTML }
        }),
      )
    const a = await sample()
    await page.waitForTimeout(450)
    const b = await sample()
    for (const [i, x] of a.entries()) {
      if (reducedMotion === 'reduce') check(x.body === b[i].body, `${x.mood} holds still under reduced motion`)
      else if (x.mood === 'mood-error') check(x.body === b[i].body, `${x.mood} settles after its one-time shake`)
      else check(x.body !== b[i].body, `${x.mood} morphs while animated`)
      check(x.still === b[i].still, `${x.mood} with animated={false} stays still`)
    }
    await page.close()
  }

  if (OUT) {
    mkdirSync(OUT, { recursive: true })
    const page = await browser.newPage({ viewport: { width: 1100, height: 700 }, deviceScaleFactor: 2 })
    page.on('pageerror', (e) => errors.push(e.message))
    await page.clock.install()
    await page.goto(`${BASE}/dev/mascot`, { waitUntil: 'networkidle' })
    await page.clock.pauseAt(Date.now() + 1000)
    const record = (name: string, script: Array<[ms: number, mood: string]>, ms: number) => recordStage(page, name, script, ms)
    // The blink lands at a random offset, so idle runs a little longer than one blink period.
    await record('idle', [[0, 'idle']], 4600)
    await record('loading', [[0, 'loading']], 3200)
    await record('happy', [[0, 'happy']], 3600)
    await record('thinking', [[0, 'thinking']], 3200)
    await record('error', [[0, 'idle'], [400, 'error']], 2000)
    await record('mood-switch', [[0, 'idle'], [800, 'loading'], [2400, 'happy'], [4200, 'thinking'], [5600, 'error'], [6800, 'idle']], 8000)
  }
  check(errors.length === 0, `no page errors ${errors.join(' | ')}`)
} finally {
  await browser.close()
}
if (failed) process.exit(1)

async function recordStage(page: Page, name: string, script: Array<[ms: number, mood: string]>, ms: number) {
  const stage = page.locator('main section').first().locator('svg').first()
  const dir = `${OUT}/${name}-frames`
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir)
  let frame = 0
  const step = async (until: number) => {
    for (; frame * 40 < until; frame++) {
      await page.clock.runFor(40)
      await stage.screenshot({ path: `${dir}/${String(frame).padStart(4, '0')}.png` })
    }
  }
  for (const [at, mood] of script) {
    await step(at)
    await page.getByRole('button', { name: mood, exact: true }).click()
  }
  await step(ms)
  const frames = ['-y', '-loglevel', 'error', '-framerate', '25', '-i', `${dir}/%04d.png`]
  execFileSync('ffmpeg', [...frames, '-vf', 'scale=220:-1:flags=lanczos,split[a][b];[a]palettegen[p];[b][p]paletteuse', `${OUT}/${name}.gif`])
  execFileSync('ffmpeg', [...frames, '-vf', 'scale=440:-2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', `${OUT}/${name}.mp4`])
  rmSync(dir, { recursive: true })
  console.log(`wrote ${OUT}/${name}.gif and .mp4 (${frame} frames)`)
}
