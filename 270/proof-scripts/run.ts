import { chromium, type Page } from 'playwright-core'
import { BASE, OUT, serve } from './lib.ts'
import { d1Rows, expectEqual, hydrated, ok, pickOption, until } from './verify-harness.ts'
const mode = process.argv[2]
const stop = await serve(mode === 'off' ? 'false' : 'true')
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const size = { width: 1280, height: 800 }
const open = async (extra = {}) => { const c = await browser.newContext({ viewport: size, locale: 'en-US', storageState: `${OUT}/auth.json`, ...extra }); const p = await c.newPage(); p.setDefaultTimeout(15_000); return p }
const errors: string[] = []
const watch = (p: Page) => (p.on('pageerror', (e) => errors.push(e.message)), p)
const page = watch(await open(mode === 'before' ? {} : { recordVideo: { dir: `${OUT}/raw-${mode}`, size } }))
const shot = (n: string, p = page) => p.screenshot({ path: `${OUT}/${mode}-${n}.png` })
const card = (i: number, p = page) => p.locator('main section').first().locator('li').nth(i)
const btn = (i: number, p = page, n = 'Convert to carousel') => card(i, p).getByRole('button', { name: n })
const dialog = (p = page) => p.getByRole('dialog')
const rows = (p = page) => dialog(p).getByRole('region').getByRole('link')
const posts = async (p = page) => { await p.goto(BASE + '/posts'); await hydrated(p, 'main li button, main button'); await p.waitForTimeout(300) }
const focused = (i: number, p = page) => btn(i, p).evaluate((b) => b === document.activeElement)
const gone = () => page.locator('dialog', { hasText: 'Convert to carousel' }).waitFor({ state: 'detached' })
const esc = async () => { await page.keyboard.press('Escape'); await gone() }
const beat = () => page.waitForTimeout(500)
try {
  await posts()
  if (mode === 'before') {
    await card(0).scrollIntoViewIfNeeded(); await page.mouse.wheel(0, 260); await beat(); await shot('posts')
    ok(`before: card 0 says ${(await card(0).locator('a,button').last().textContent())}`)
  } else {
    expectEqual('all video cards say Convert to carousel, none says Open conversion', `${await page.locator('main li').getByText('Convert to carousel', { exact: true }).count()} ${await page.getByText('Open conversion').count()}`, '24 0')
    await page.mouse.wheel(0, 260); await beat(); await shot('posts')
    await btn(0).click(); await rows().first().waitFor(); await beat(); await shot('one')
    expectEqual('one carousel listed', await rows().count(), 1)
    await rows().first().click(); await page.waitForURL(/\/carousels\/[^/]+\/[^/]+$/); ok('it opens in the editor'); await beat()
    await posts()
    await btn(6).click(); await rows().first().waitFor(); await beat(); await shot('several')
    expectEqual('three listed, newest first', (await rows().locator('p.font-medium').allTextContents()).join(), 'Three hooks that work,Behind the scenes,Morning routine')
    await esc(); expectEqual('Escape returns focus', await focused(6), true)
    // keyboard only
    await page.keyboard.press('Enter'); await rows().first().waitFor()
    const names: string[] = []
    for (let i = 0; i < 6; i++) { names.push(await page.evaluate(() => (document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent ?? document.activeElement?.tagName ?? '').slice(0, 24))); await page.keyboard.press('Tab') }
    console.log('  tab order:', names.join(' | '))
    await esc()
    await btn(6).click(); await dialog().getByRole('button', { name: 'Close' }).click(); await gone(); expectEqual('× returns focus', await focused(6), true)
    // 25
    await btn(1).click(); await rows().first().waitFor()
    expectEqual('all 125 listed and counted, no Show more', `${await rows().count()} ${await dialog().getByText('125 carousels').count()} ${await dialog().getByRole('button', { name: 'Show more' }).count()}`, '125 1 0')
    await beat(); await shot('many')
    expectEqual('the list scrolls inside the dialog', await dialog().locator('ul').evaluate((u) => u.scrollHeight > u.clientHeight), true)
    await dialog().locator('ul').hover(); await page.mouse.wheel(0, 20_000); await beat(); await shot('many-end')
    expectEqual('the wheel reaches the oldest', await rows().last().evaluate((a) => { const r = a.getBoundingClientRect(), u = a.closest('ul')!.getBoundingClientRect(); return `${a.querySelector('p.font-medium')!.textContent} ${r.bottom <= u.bottom + 1}` }), 'Idea 1 true')
    await rows().first().focus(); await page.keyboard.press('Shift+Tab'); await page.keyboard.press('Tab'); for (let k = 0; k < 6; k++) await page.keyboard.press('Tab')
    expectEqual('Tab scrolls the focused row into view', await page.evaluate(() => { const a = document.activeElement!, r = a.getBoundingClientRect(), u = a.closest('ul')!.getBoundingClientRect(); return `${a.querySelector('p.font-medium')?.textContent} ${r.top >= u.top - 1 && r.bottom <= u.bottom + 1}` }), 'Idea 119 true')
    await esc()
    // deleted
    await btn(2).click(); await dialog().getByText('Loading…').waitFor({ state: 'detached' }); await beat(); await shot('deleted')
    expectEqual('no carousels: only the create action', `${await rows().count()} ${await dialog().getByText('Create a new carousel').count()} ${await dialog().getByRole('alert').count()}`, '0 1 0')
    await esc()
    // failed, running
    await btn(3).click(); await dialog().getByText(/looks private or deleted/).waitFor(); await beat(); await shot('failed')
    await dialog().getByRole('link', { name: 'See details' }).click(); await page.getByRole('heading', { name: /couldn't get this video/ }).waitFor(); ok('See details opens the failure page')
    await posts(); await btn(4).click(); await dialog().getByText('Grabbing the video and its cover…').waitFor(); await beat(); await shot('running')
    await dialog().getByRole('link', { name: 'See details' }).click(); await page.waitForURL(/proof-vc-4/); ok('See details opens the progress')
    // load failure
    await posts()
    let broken = true
    await page.route('**/_serverFn/**', (r) => (broken ? r.abort() : r.continue()))
    await btn(6).click(); await dialog().getByRole('alert').getByText("Couldn't load this video's carousels.").waitFor(); await shot('load-failed')
    expectEqual('create stays available', await dialog().getByText('Create a new carousel').count(), 1)
    broken = false; await dialog().getByRole('button', { name: 'Try again' }).click(); await rows().first().waitFor(); ok('Try again loads the list')
    await page.unrouteAll(); await esc()
    // create
    const count = (i: number) => Number(d1Rows(`select count(*) n from carousel c join video_conversion v on v.id=c.conversion_id where v.post_id=(select id from post order by posted_at desc limit 1 offset ${i})`)[0].n)
    if (mode === 'on') {
      await btn(0).click(); await dialog().getByRole('link', { name: 'Create a new carousel' }).click()
      const aside = page.getByRole('complementary', { name: 'Selected video' })
      await aside.getByRole('link').first().waitFor(); await beat(); await shot('picker')
      await pickOption(aside, 'Style', 'None'); await aside.getByRole('button', { name: 'Convert to carousel' }).click()
      await page.waitForURL(/\/carousels\/(?!new)[^/]+\/[^/]+$/); await beat()
      await posts(); await btn(0).click(); await until('2 rows', async () => ((await rows().count()) === 2 ? true : null)); ok('the new carousel is in the list'); await beat(); await shot('after-create')
      await esc()
      await card(5).getByRole('link', { name: 'Convert to carousel' }).click(); await aside.getByRole('combobox', { name: /^Style/ }).waitFor(); expectEqual('never-converted goes straight to the picker, no list', await aside.getByRole('link').count(), 0)
    } else {
      const use = async () => { await dialog().getByRole('button', { name: /Copy prompt/i }).first().click() }
      const had = count(0)
      await btn(0).click(); await dialog().getByRole('button', { name: 'Create a new carousel' }).click(); await dialog().getByText('Make it with').or(dialog().getByRole('tablist')).first().waitFor(); await beat(); await shot('handoff')
      await use(); await until('board saved', () => (count(0) === had + 1 ? true : null))
      await esc(); expectEqual('focus returns after list, hand-off, Escape', await focused(0), true)
      await btn(0).click(); await until('one more row', async () => ((await rows().count()) === had + 1 ? true : null)); ok('the new carousel is in the list'); await beat(); await shot('after-create'); await esc()
      await btn(5).click(); await dialog().getByRole('tablist').waitFor(); ok('never-converted opens the hand-off sheet at once')
      await use(); await until('converted', () => (count(5) === 1 ? true : null)); await esc()
      await page.waitForTimeout(1500); expectEqual('focus survives the reload of posts', await focused(5), true)
      await btn(5).click(); await rows().first().waitFor(); ok('its next click lists the new carousel without a page reload'); await shot('just-converted')
    }
    // phone and Spanish
    const phone = watch(await open({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })); await posts(phone)
    await btn(6, phone).click(); await rows(phone).first().waitFor(); await phone.waitForTimeout(400); await shot('phone', phone)
    expectEqual('no sideways scroll on the phone', await phone.evaluate(() => document.documentElement.scrollWidth), 390)
    await phone.setViewportSize({ width: 375, height: 568 })
    for (const [i, name] of [[1, 'many'], [3, 'failed']] as const) {
      const [{ id, a }] = d1Rows(`select id, social_account_id a from post order by posted_at desc limit 1 offset ${i}`)
      await phone.goto(`${BASE}/carousels/new?account=${a}&post=${id}`)
      const aside = phone.getByRole('complementary', { name: 'Selected video' }); await aside.getByRole('region').getByRole('link').first().waitFor(); await phone.waitForTimeout(400)
      await shot(`picker-568-${name}`, phone); expectEqual(`the picker's sheet fits a 568px phone (${name})`, (await aside.boundingBox())!.y >= 0, true)
    }
    const es = watch(await open()); await es.context().addCookies([{ name: 'glendy_locale', value: 'es', url: BASE }]); await posts(es)
    await btn(1, es, 'Convertir en carrusel').click(); await rows(es).first().waitFor(); await es.waitForTimeout(400); await shot('es', es)
    expectEqual('Spanish dialog', `${await dialog(es).getByText('Crear un carrusel nuevo').count()} ${await dialog(es).getByText('125 carruseles').count()}`, '1 1')
    expectEqual('no page errors', errors.join(), '')
  }
  console.log(`PASS ${mode}`)
} catch (e) { await shot('FAIL'); console.log(page.url()); console.log(String(e)); process.exitCode = 1 } finally { await page.context().close(); await browser.close(); await stop() }
