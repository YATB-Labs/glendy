// Proof for the TikTok review gate. Run from the repo root on a verify:flow state (publish feature) with
// TIKTOK_DIRECT_POST_AUDITED=false in a fake .dev.vars on :3210:
//   VERIFY_STATE=.wrangler/verify/run-<id> EMAIL=verify+<id>@example.com node .pr-artifacts/<branch>/capture-gate.ts <outDir>
import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { chromium, type Page } from 'playwright-core'
import { startFakeMeta } from '../../../scripts/fake-meta.ts'
import { startFakeTiktok } from '../../../scripts/fake-tiktok.ts'
import { d1Rows, hydrated } from '../../../scripts/verify-harness.ts'

const BASE = 'http://localhost:3210'
const out = process.argv[2]
mkdirSync(out, { recursive: true })
const email = process.env.EMAIL!
const fakeTiktok = await startFakeTiktok()
const fakeMeta = await startFakeMeta()
const server = spawn('npx', ['vite', 'dev', '--port', '3210', '--strictPort'], { stdio: 'ignore', detached: true, env: { ...process.env, GLENDY_LOCAL_BINDINGS: '1' } })
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
for (let i = 0; ; i++) {
  if (await fetch(`${BASE}/login`).then((r) => r.ok, () => false)) break
  if (i > 120) throw new Error('server did not start')
  await sleep(1000)
}

const dialogOf = (page: Page) => page.getByRole('dialog')
const lockedChip = (page: Page) => dialogOf(page).getByRole('group', { name: 'Accounts' }).getByRole('button', { name: /in review/ }).first()
const bubble = (page: Page) => dialogOf(page).getByRole('tooltip').filter({ visible: true })

async function openComposer(page: Page) {
  await page.goto(`${BASE}/calendar`)
  await hydrated(page, 'main button')
  await page.getByRole('button', { name: '+ New post' }).first().click()
  const dialog = dialogOf(page)
  await dialog.getByRole('heading', { name: 'New post' }).waitFor()
  await dialog.getByLabel('Photos or videos').setInputFiles('public/brand/glendy-1024.png')
  await dialog.getByRole('list', { name: /^Files in order/ }).getByRole('listitem').first().waitFor()
  await page.waitForFunction(() => !document.querySelector('[role=dialog] [role=progressbar]'), null, { timeout: 60_000 })
  await lockedChip(page).waitFor()
  await page.waitForTimeout(800)
}

const bubbles = async (page: Page) => (await bubble(page).allTextContents()).map((t) => t.trim())

const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 1100 }, recordVideo: { dir: out, size: { width: 1280, height: 1100 } } })
  const page = await context.newPage()
  await page.goto(`${BASE}/login`)
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill('verify-password-123')
  await page.getByRole('button', { name: /log in|sign in/i }).click()
  await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 30_000 })

  await openComposer(page)
  const dialog = dialogOf(page)
  const chips = dialog.getByRole('group', { name: 'Accounts' }).getByRole('button')
  console.log(
    'chips',
    JSON.stringify(await chips.evaluateAll((els) => els.map((el) => ({ name: el.textContent?.trim(), disabled: (el as HTMLButtonElement).disabled, ariaDisabled: el.getAttribute('aria-disabled'), describedBy: el.getAttribute('aria-describedby') }))), null, 1),
  )
  console.log('at rest, bubbles shown:', await bubbles(page))
  await page.screenshot({ path: `${out}/composer-at-rest.png` })

  const tiktok = lockedChip(page)
  await tiktok.hover()
  await bubble(page).first().waitFor()
  await page.waitForTimeout(600)
  console.log('hover, bubbles shown:', await bubbles(page))
  console.log('hovered chip description:', await tiktok.evaluate((el) => document.getElementById(el.getAttribute('aria-describedby')!)?.textContent))
  await page.screenshot({ path: `${out}/composer-hover.png` })
  await page.mouse.move(5, 5)
  await page.waitForTimeout(400)
  console.log('mouse away, bubbles shown:', (await bubbles(page)).length)

  // A locked chip ignores a click: it stays unpressed (force: Playwright counts aria-disabled as not enabled).
  await tiktok.click({ force: true })
  console.log('tiktok pressed after click:', await tiktok.getAttribute('aria-pressed'))
  await page.mouse.move(5, 5)

  // Keyboard: Tab onto the chip from the one before it.
  await tiktok.focus()
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('Tab')
  await bubble(page).first().waitFor()
  await page.waitForTimeout(600)
  console.log('keyboard focus, bubbles shown:', (await bubbles(page)).length, 'focused:', await page.evaluate(() => document.activeElement?.textContent?.trim()))
  await page.screenshot({ path: `${out}/composer-keyboard-focus.png` })
  await page.keyboard.press('Tab')
  await page.waitForTimeout(400)
  console.log('tabbed away, bubbles shown:', (await bubbles(page)).length)
  await page.waitForTimeout(800)

  // The server refuses TikTok even when a client sends it directly, while Instagram in the same request posts.
  const brandId = String(d1Rows(`select b.id from brand b join user u on u.id = b.owner_user_id where u.email = '${email}'`)[0].id)
  const accountOf = (platform: string) => String(d1Rows(`select a.id from social_account a join social_connection c on c.social_account_id = a.id where c.brand_id = '${brandId}' and a.platform = '${platform}' limit 1`)[0].id)
  const image = String(d1Rows(`select id from media where brand_id = '${brandId}' and kind = 'image' and status = 'ready' order by created_at desc limit 1`)[0].id)
  const result = await page.evaluate(
    async ([brand, media, tt, ig]) => {
      const fns = (await import(/* @vite-ignore */ '/src/server/publish/functions.ts')) as Record<string, (arg: { data: unknown }) => Promise<unknown>>
      return fns.publishPost({
        data: {
          postId: crypto.randomUUID(),
          brandId: brand,
          mediaIds: [media],
          caption: 'review gate proof',
          targets: [
            { accountId: tt, jobId: crypto.randomUUID(), settings: { privacy: 'SELF_ONLY', allowComment: true, allowDuet: false, allowStitch: false, brandedContent: false, yourBrand: false } },
            { accountId: ig, jobId: crypto.randomUUID(), settings: {} },
          ],
        },
      })
    },
    [brandId, image, accountOf('tiktok'), accountOf('instagram')] as const,
  )
  console.log('publishPost (tiktok + instagram):', JSON.stringify(result, (k, v) => (k === 'job' ? { platform: v.platform, status: v.status } : v)))

  // The carousel Share sheet uses the same form: a blank carousel, Share, Post tab.
  const made = (await page.evaluate(async () => {
    const fns = (await import(/* @vite-ignore */ '/src/server/carousel/functions.ts')) as Record<string, (arg: { data: unknown }) => Promise<unknown>>
    return fns.startScratchCarousel({ data: { title: 'Review gate', requestId: crypto.randomUUID() } })
  })) as { ok: true; conversionId: string; carousel: { id: string } }
  console.log('scratch carousel', JSON.stringify(made).slice(0, 200))
  await page.goto(`${BASE}/carousels/${made.conversionId}/${made.carousel.id}`)
  await page.locator('[data-canvas]').waitFor()
  await page.waitForTimeout(3000)
  await page.getByRole('button', { name: 'Share', exact: true }).click()
  await dialog.getByRole('tab', { name: 'Post' }).click()
  await lockedChip(page).hover({ timeout: 60_000 })
  await bubble(page).first().waitFor()
  await page.waitForTimeout(800)
  console.log('share sheet hover, bubbles shown:', (await bubbles(page)).length)
  await page.screenshot({ path: `${out}/share-sheet-hover.png` })
  const state = await context.storageState()
  await context.close()

  // Phone: no hover, so a tap opens the bubble and a second tap closes it.
  const phone = await browser.newContext({ storageState: state, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, recordVideo: { dir: `${out}/phone`, size: { width: 390, height: 844 } } })
  const mobile = await phone.newPage()
  await openComposer(mobile)
  await lockedChip(mobile).scrollIntoViewIfNeeded()
  await mobile.screenshot({ path: `${out}/phone-at-rest.png` })
  await lockedChip(mobile).tap({ force: true })
  await bubble(mobile).first().waitFor()
  await mobile.waitForTimeout(600)
  console.log('phone tap, bubbles shown:', (await bubbles(mobile)).length, 'pressed:', await lockedChip(mobile).getAttribute('aria-pressed'))
  await mobile.screenshot({ path: `${out}/phone-tap.png` })
  await lockedChip(mobile).tap({ force: true })
  await mobile.waitForTimeout(600)
  console.log('phone second tap, bubbles shown:', (await bubbles(mobile)).length)
  await phone.close()
} finally {
  await browser.close()
  fakeTiktok.close()
  fakeMeta.close()
  if (server.pid) process.kill(-server.pid, 'SIGTERM')
}
