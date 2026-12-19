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

async function shot(page: Page, name: string) {
  for (const [width, height, file] of [[1280, 1100, name], [390, 844, `${name}-390`]] as const) {
    await page.setViewportSize({ width, height })
    await page.waitForTimeout(500)
    await page.screenshot({ path: `${out}/${file}.png` })
  }
  await page.setViewportSize({ width: 1280, height: 1100 })
}

const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 1100 }, recordVideo: { dir: out, size: { width: 1280, height: 1100 } } })
  const page = await context.newPage()
  await page.goto(`${BASE}/login`)
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill('verify-password-123')
  await page.getByRole('button', { name: /log in|sign in/i }).click()
  await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 30_000 })

  await page.goto(`${BASE}/calendar`)
  await hydrated(page, 'main button')
  await page.getByRole('button', { name: '+ New post' }).first().click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('heading', { name: 'New post' }).waitFor()
  await dialog.getByLabel('Photos or videos').setInputFiles('public/brand/glendy-1024.png')
  await dialog.getByRole('list', { name: /^Files in order/ }).getByRole('listitem').first().waitFor()
  await page.waitForFunction(() => !document.querySelector('[role=dialog] [role=progressbar]'), null, { timeout: 60_000 })
  await dialog.getByText('hey traveler').waitFor()
  await page.waitForTimeout(800)
  await shot(page, 'composer-tiktok-locked')

  const chips = dialog.getByRole('group', { name: 'Accounts' }).getByRole('button')
  const states = await chips.evaluateAll((els) =>
    els.map((el) => ({ name: el.textContent?.trim(), disabled: (el as HTMLButtonElement).disabled, describedBy: el.getAttribute('aria-describedby') })),
  )
  console.log('chips', JSON.stringify(states, null, 1))
  // A locked chip ignores a click (force past the disabled check to prove it stays unpressed).
  const tiktok = chips.filter({ hasText: 'in review' }).first()
  await tiktok.click({ force: true })
  console.log('tiktok pressed after click:', await tiktok.getAttribute('aria-pressed'))
  await page.waitForTimeout(1200)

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
  await dialog.getByText('hey traveler').waitFor({ timeout: 60_000 })
  await page.waitForTimeout(800)
  await shot(page, 'share-sheet-tiktok-locked')
  await context.close()
} finally {
  await browser.close()
  fakeTiktok.close()
  fakeMeta.close()
  if (server.pid) process.kill(-server.pid, 'SIGTERM')
}
