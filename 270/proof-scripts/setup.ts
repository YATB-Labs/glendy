import { chromium } from 'playwright-core'
import { BASE, OUT, serve, serverLog } from './lib.ts'
import { codeSentTo, d1Rows, hydrated, pickOption, skipWelcomeStory, submitWhenTurnstileReady, until } from './verify-harness.ts'
const stop = await serve('true')
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'en-US' })
const page = await ctx.newPage(); page.setDefaultTimeout(20_000)
try {
  const email = `proof+${Date.now()}@example.com`
  await page.goto(BASE + '/signup'); await hydrated(page, 'input[name=email]')
  await page.getByLabel('Email').fill(email); await page.getByLabel('Password').fill('verify-password-123')
  const since = serverLog().length
  await submitWhenTurnstileReady(page, 'Create account')
  await page.getByLabel('Code').fill(await codeSentTo(serverLog, email, since))
  await page.getByRole('button', { name: 'Create account' }).click()
  await skipWelcomeStory(page, BASE); await hydrated(page, 'input[name=displayName]')
  await page.getByLabel('Your name').fill('Dana Kim'); await page.getByRole('radio', { name: /Creators or brands I manage/ }).check()
  await pickOption(page, 'How did you hear about', 'A friend or colleague')
  await page.getByRole('button', { name: 'Continue' }).click(); await page.waitForURL(BASE + '/onboarding/brand')
  await hydrated(page, 'input[name=brandName]'); await page.getByLabel('Brand name').fill('Dana Studio')
  await page.getByRole('button', { name: 'Continue' }).click(); await page.waitForURL(BASE + '/onboarding/connect')
  const { id: brandId, owner_user_id: userId } = d1Rows('select id, owner_user_id from brand')[0]
  await page.getByRole('button', { name: /^(Continue|Skip for now)$/ }).click(); await page.waitForURL(BASE + '/mcp')
  await page.goto(`${BASE}/api/auth/tiktok?brand=${brandId}&return=app`)
  await page.getByRole('button', { name: 'Authorize as @dana.kim' }).click()
  await page.waitForURL((u) => u.origin === BASE)
  await until('posts', () => (Number(d1Rows(`select count(*) n from post where cover_key is not null`)[0].n) >= 24 ? true : null), 40_000)
  await page.goto(BASE + '/posts'); await hydrated(page, 'main button')
  const card = page.locator('main li').first()
  console.log('unconverted card is a', await card.getByRole('link', { name: 'Convert to carousel' }).count(), 'link')
  await card.getByRole('link', { name: 'Convert to carousel' }).click()
  await pickOption(page.getByRole('complementary', { name: 'Selected video' }), 'Style', 'None')
  await page.getByRole('button', { name: 'Convert to carousel' }).click()
  await page.waitForURL(/\/carousels\/(?!new)[^/]+\/[^/]+$/)
  console.log('converted for real, waiting for the draft')
  await until('draft', () => (d1Rows(`select status from carousel`)[0]?.status === 'draft' ? true : null), 180_000)
  const posts = d1Rows('select id from post order by posted_at desc limit 8').map((r) => r.id)
  const seed = (i: number, status: string, error: string | null, titles: [string, string][]) => {
    const vc = `proof-vc-${i}`
    d1Rows(`insert into video_conversion (id, brand_id, post_id, created_by_user_id, status, error_code, created_at, updated_at) values ('${vc}','${brandId}','${posts[i]}','${userId}','${status}',${error ? `'${error}'` : 'null'},${Date.now()},${Date.now()})`)
    titles.forEach(([title, st], n) => { const at = Date.now() - n * 3_600_000
      d1Rows(`insert into carousel (id, conversion_id, brand_id, created_by_user_id, status, title, revision, doc, created_at, updated_at) select '${vc}-${n}','${vc}',brand_id,created_by_user_id,'${st}','${title}',1,${st === 'draft' ? `json_set(doc,'$.title','${title}')` : 'null'},${at},${at} from carousel where doc is not null limit 1`) })
  }
  seed(1, 'ready', null, Array.from({ length: 125 }, (_, n): [string, string] => [`Idea ${125 - n}`, 'draft']))
  seed(2, 'ready', null, [])
  seed(3, 'failed', 'post_unavailable', [['Earlier draft', 'draft']])
  seed(4, 'queued', null, [['', 'generating']])
  seed(6, 'ready', null, [['Three hooks that work', 'draft'], ['Behind the scenes', 'draft'], ['Morning routine', 'draft']])
  await ctx.storageState({ path: `${OUT}/auth.json` })
  console.log('setup done')
} catch (e) { await page.screenshot({ path: `${OUT}/setup-fail.png` }); console.log(page.url(), serverLog().slice(-1500)); throw e } finally { await browser.close(); await stop() }
