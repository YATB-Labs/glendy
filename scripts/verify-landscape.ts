// The 16:9 shape for verify:flow (docs/design/carousel-editor.md, "Export and download"), on the carousel the editor
// journey edited: a 16:9 copy from the title menu, the header's shape control and Undo on it, its layouts and feed
// preview, and Share to Instagram, the Page and TikTok, whose export is 1920 × 1080. The copy is deleted at the end, so
// the carousel and its conversion are as they were for the blocks after this one.
import type { Page } from 'playwright-core'
import { jpegSize } from '../src/lib/jpeg.ts'
import { type Doc, d1Rows, expectEqual, ok, openSizes, pickOption, pickRatio, r2Object, shots, until } from './verify-harness.ts'

type Ids = { page: Page; base: string; conversionId: string; carouselId: string }

export async function verifyLandscape({ page, base, conversionId, carouselId }: Ids) {
  const docText = (id: string) => String(d1Rows(`select doc from carousel where id = '${id}'`)[0].doc)
  const docOf = (id: string) => JSON.parse(docText(id)) as Doc
  const before = docText(carouselId)
  const canvas = page.locator('[data-canvas]')
  const canvasIs = async (ratio: number) => {
    const box = await canvas.boundingBox()
    return box !== null && Math.abs(box.height - box.width / ratio) <= 1 ? true : null
  }

  await page.goto(`${base}/carousels/${conversionId}/${carouselId}`)
  await canvas.waitFor()
  const sizes = await openSizes(page)
  expectEqual('the shape panel has the four shapes, marks the one in use and lists eight platforms', JSON.stringify([
    await sizes.getByRole('button', { name: /^\d+:\d+ / }).allInnerTexts().then((all) => all.map((o) => o.replace(/\s+/g, ' ').trim())),
    (await sizes.locator('[aria-pressed=true]').innerText()).split(/\s/)[0],
    await sizes.locator('section').last().getByRole('button').allInnerTexts(),
  ]), JSON.stringify([['4:5 Portrait', '1:1 Square', '9:16 Tall', '16:9 Landscape'], (JSON.parse(before) as Doc).aspect, ['Instagram', 'Facebook', 'X (Twitter)', 'YouTube', 'Pinterest', 'LinkedIn', 'Reddit', 'Snapchat']]))
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Carousel menu' }).click()
  await page.getByRole('menuitem', { name: 'Copy as 16:9 Landscape' }).click()
  await page.waitForURL((url) => url.pathname.startsWith(`/carousels/${conversionId}/`) && !url.pathname.endsWith(carouselId))
  const copyId = new URL(page.url()).pathname.split('/').at(-1)!
  await canvas.waitFor()
  await until("the copy's canvas to be 16:9", () => canvasIs(16 / 9))
  const copy = docOf(copyId)
  expectEqual(
    'Copy as 16:9 Landscape opens a 16:9 copy with every slide, and leaves the original alone',
    `${copy.aspect} ${copy.title.endsWith(' (16:9)')} ${copy.slides.length} ${docText(carouselId) === before}`,
    `16:9 true ${(JSON.parse(before) as Doc).slides.length} true`,
  )
  await shots(page, 'landscape-editor')

  // Reshaped on the copy: a revision of the original would leave it without an export, which the next block reads.
  const landscape = docText(copyId)
  await pickRatio(page, '4:5')
  await until('the shape to save as 4:5', () => (docOf(copyId).aspect === '4:5' ? true : null))
  await until('the canvas to turn 4:5', () => canvasIs(4 / 5))
  await pickRatio(page, '16:9')
  await until('the shape to save as 16:9', () => (docOf(copyId).aspect === '16:9' ? true : null))
  await until('the canvas to turn 16:9', () => canvasIs(16 / 9))
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await until('Undo to turn it 4:5', () => (docOf(copyId).aspect === '4:5' ? true : null))
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await until('Undo to put the 16:9 copy back', () => (docText(copyId) === landscape ? true : null))
  await until('the canvas to be 16:9 again', () => canvasIs(16 / 9))
  ok('the shape control turns the copy 4:5 and 16:9, the canvas follows, and Undo puts it back exactly')

  await verifyCustomSize(page, () => docText(copyId) === landscape, async (aspect) => {
    await until(`the shape to save as ${aspect}`, () => (docOf(copyId).aspect === aspect ? true : null))
    const [w, h] = aspect.split('x').map(Number)
    await until(`the canvas to be ${aspect}`, () => canvasIs(w / h))
  })
  // However many sizes were tried, Resize is one step back.
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await until('Undo to put the 16:9 copy back', () => (docText(copyId) === landscape ? true : null))
  await until('the canvas to be 16:9 again', () => canvasIs(16 / 9))

  // Create a new carousel, from the same panel: a second board at the size, and this one as it was.
  const resize = await openSizes(page)
  await resize.getByLabel('Width (px)').fill('1080')
  await resize.getByLabel('Height (px)').fill('1440')
  await shots(page, 'resize-or-copy')
  const viewport = page.viewportSize()!
  const oneLine: boolean[] = []
  for (const width of [viewport.width, 390, 360]) {
    await page.setViewportSize({ width, height: viewport.height })
    const [first, second] = await Promise.all(['Resize this carousel', 'Create a new carousel'].map(async (name) => (await resize.getByRole('button', { name }).boundingBox())!.y))
    oneLine.push(first === second)
    if (width === 360 && process.env.VERIFY_SHOTS) await page.screenshot({ path: `${process.env.VERIFY_SHOTS}/resize-or-copy-360.png` })
  }
  await page.setViewportSize(viewport)
  expectEqual('both buttons share one line at desktop, 390 and 360 px', oneLine.join(), 'true,true,true')
  await resize.getByRole('button', { name: 'Create a new carousel' }).click()
  await page.waitForURL((url) => url.pathname.startsWith(`/carousels/${conversionId}/`) && !url.pathname.endsWith(copyId))
  const secondId = new URL(page.url()).pathname.split('/').at(-1)!
  await until('the second copy to be 3:4', () => canvasIs(3 / 4))
  const second = docOf(secondId)
  expectEqual(
    'Create a new carousel opens a 1080 × 1440 copy with the same slides, and leaves the carousel alone',
    `${second.aspect} ${second.title} ${JSON.stringify(second.slides) === JSON.stringify(copy.slides)} ${docText(copyId) === landscape}`,
    `1080x1440 ${copy.title} (1080 × 1440) true true`,
  )
  await shots(page, 'resize-copy-editor')
  await page.getByRole('button', { name: 'Carousel menu' }).click()
  await page.getByRole('menuitem', { name: 'Delete carousel' }).click()
  await page.getByRole('button', { name: 'Yes, delete' }).click()
  await until('the second copy to be deleted', () => (d1Rows(`select id from carousel where id = '${secondId}'`).length === 0 ? true : null))
  await page.goto(`${base}/carousels/${conversionId}/${copyId}`)
  await canvas.waitFor()

  const strip = page.getByRole('region', { name: 'Final Carousel' })
  await strip.getByRole('button', { name: '+ Add slide' }).click()
  const layouts = page.getByRole('dialog', { name: 'Add slide' })
  await layouts.getByRole('button', { name: 'Hook' }).waitFor()
  await shots(page, 'landscape-layouts')
  await page.keyboard.press('Escape')
  await layouts.waitFor({ state: 'detached' })

  // Preview opens on the slide selected in the strip, or on slide 1 with none selected. Read from the pager's own scroll.
  const slideCount = copy.slides.length
  const previewOpensOn = async () => {
    await strip.getByRole('button', { name: 'Preview' }).click()
    const feed = page.getByRole('dialog', { name: 'Preview' })
    const pager = feed.getByRole('group', { name: `${slideCount} slides`, exact: true })
    await pager.getByRole('group').first().locator('*').first().waitFor()
    const shown = await pager.evaluate((el) => Math.round(el.scrollLeft / el.clientWidth) + 1)
    const said = (await feed.getByText(`of ${slideCount}`).last().textContent())?.trim()
    await shots(page, `preview-opens-on-${shown}`)
    // By ×: without a click in between, Chrome lets one Escape close Preview and Share together.
    await feed.getByRole('button', { name: 'Close' }).click()
    await feed.waitFor({ state: 'detached' })
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click()
    await page.getByRole('dialog').waitFor({ state: 'detached' })
    return `${shown} (${said})`
  }
  // The last filled slot: an empty one has no "Remove … from carousel".
  await strip.getByRole('listitem').filter({ has: page.getByRole('button', { name: /^Remove Slide \d+ from carousel$/ }) }).last().getByRole('button').first().click()
  const onSelected = await previewOpensOn()
  // Each Escape backs out one level: a sheet, a layer, then the slide.
  await until('no slide to be selected', async () => {
    if ((await strip.locator('[aria-current="true"]').count()) === 0) return true
    await page.keyboard.press('Escape')
    return null
  })
  const onNone = await previewOpensOn()
  expectEqual(
    'Preview opens on the selected slide, and on slide 1 when none is selected',
    `${slideCount > 1} ${onSelected}, ${onNone}`,
    `true ${slideCount} (Slide ${slideCount} of ${slideCount}), 1 (Slide 1 of ${slideCount})`,
  )

  // Preview opens over the Share dialog, which stays when the preview closes.
  await strip.getByRole('button', { name: 'Preview' }).click()
  const preview = page.getByRole('dialog', { name: 'Preview' })
  const platform = preview.getByRole('combobox', { name: /^Platform/ })
  await platform.waitFor()
  const warnings = preview.getByText("can't be 16:9")
  const opensOn = `${(await platform.textContent())?.trim()} ${await warnings.count()}`
  await shots(page, 'landscape-preview-instagram')
  await pickOption(preview, 'Platform', 'TikTok')
  expectEqual('Preview opens on Instagram with no warning about the shape, and TikTok has none either', `${opensOn} ${await warnings.count()}`, 'Instagram 0 0')
  await shots(page, 'landscape-preview-tiktok')
  await verifyFullSize(page, slideCount)
  // The full-size view gave its focus back, so this Escape is Preview's.
  await page.keyboard.press('Escape')
  await preview.waitFor({ state: 'detached' })

  const sheet = page.getByRole('dialog')
  await sheet.getByRole('tab', { name: 'Post' }).click()
  const chips = sheet.getByRole('group', { name: 'Accounts' })
  const chip = (name: RegExp) => chips.getByRole('button', { name })
  await chip(/dana\.studio/).waitFor()
  const state = async (name: RegExp) => `${await chip(name).getAttribute('aria-pressed')}/${(await chip(name).isDisabled()) ? 'off' : 'on'}`
  expectEqual(
    'at 16:9 Instagram, the Page and TikTok all take the carousel, and no reason names the shape',
    `${await state(/dana\.studio/)} ${await state(/Dana's Bakery/)} ${await state(/dana\.kim/)} ${await sheet.locator('[id^="reason-"]').filter({ hasText: '16:9' }).count()}`,
    'true/on true/on true/on 0',
  )
  const caption = 'Landscape from the Share sheet'
  await sheet.getByLabel('Caption', { exact: true }).fill(caption)
  const tab = (name: string) => sheet.getByRole('tablist', { name: 'Edit for' }).getByRole('tab', { name })
  await tab('@dana.kim').click()
  const tiktokForm = sheet.getByRole('region', { name: 'TikTok settings' })
  await tiktokForm.getByText('Posting to TikTok as').waitFor()
  await pickOption(tiktokForm, 'Who can view this photo', 'Everyone')
  await tab('All').click()
  await shots(page, 'landscape-share')
  await sheet.getByRole('button', { name: 'Post to 3 accounts' }).click()
  await sheet.getByRole('heading', { name: /^Your (first )?carousel is live$/ }).waitFor({ timeout: 120_000 })
  expectEqual(
    'the 16:9 carousel is published to Instagram, the Page and TikTok',
    d1Rows(`select platform, status from publish_job where caption = '${caption}' order by platform`).map((j) => `${j.platform} ${j.status}`).join(', '),
    'facebook published, instagram published, tiktok published',
  )
  const images = d1Rows(
    `select i.r2_key as key, i.width, i.height from carousel_export_image i join carousel_export e on e.id = i.export_id where e.carousel_id = '${copyId}' and e.status = 'ready' order by i.ordinal`,
  )
  expectEqual(
    'every exported slide is a 1920 × 1080 JPEG in R2, and D1 says so',
    images
      .map((i) => {
        const jpeg = jpegSize(r2Object(String(i.key)))
        return `${i.width}x${i.height} ${jpeg?.width}x${jpeg?.height}`
      })
      .join(' | '),
    copy.slides.map(() => '1920x1080 1920x1080').join(' | '),
  )
  await sheet.getByRole('button', { name: 'Close' }).click()
  await sheet.waitFor({ state: 'detached' })

  // Save as style, next, finds the carousel by its title, which the copy's title holds too.
  await page.getByRole('button', { name: 'Carousel menu' }).click()
  await page.getByRole('menuitem', { name: 'Delete carousel' }).click()
  await page.getByRole('button', { name: 'Yes, delete' }).click()
  // The video's page sends on to its newest carousel.
  await page.waitForURL((url) => url.pathname.startsWith(`/carousels/${conversionId}/`) && !url.pathname.endsWith(copyId))
  expectEqual('the copy is deleted', d1Rows(`select id from carousel where id = '${copyId}'`).length, 0)
  await page.goto(`${base}/carousels/${conversionId}/${carouselId}`)
  await canvas.waitFor()
}

/** A custom size from the header's shape control, and Share saying which accounts can't take it. `saved` waits for the size to save. */
async function verifyCustomSize(page: Page, untouched: () => boolean, saved: (aspect: string) => Promise<void>) {
  const panel = await openSizes(page)
  // A ratio, then a size from a platform, then an exact one: nothing saves until Resize this carousel.
  await panel.getByLabel('Ratio width').fill('3')
  await panel.getByLabel('Ratio height').fill('4')
  await page.keyboard.press('Enter')
  expectEqual('a typed 3:4 reads 1080 × 1440', `${await panel.getByLabel('Width (px)').inputValue()} ${await panel.getByLabel('Height (px)').inputValue()}`, '1080 1440')
  await panel.getByText('Not accepted by Instagram.').waitFor()
  await panel.getByRole('button', { name: 'Keep ratio' }).click()
  await panel.getByLabel('Width (px)').fill('900')
  expectEqual('Keep ratio works out the other side', await panel.getByLabel('Height (px)').inputValue(), '1200')
  await page.keyboard.press('Enter')
  await panel.getByRole('button', { name: 'Keep ratio' }).click()
  await panel.getByRole('button', { name: 'Pinterest' }).click()
  expectEqual('opening a platform moves the focus to Back', await panel.getByRole('button', { name: 'Back to all sizes' }).evaluate((b) => b === document.activeElement), true)
  await shots(page, 'custom-size-platform')
  await panel.getByRole('button', { name: /^Pin 3/ }).click()
  await panel.getByRole('button', { name: 'Back to all sizes' }).click()
  expectEqual('Pin 3 reads 1200 × 472', `${await panel.getByLabel('Width (px)').inputValue()} ${await panel.getByLabel('Height (px)').inputValue()}`, '1200 472')
  expectEqual('Back puts the focus on the platform', await panel.getByRole('button', { name: 'Pinterest' }).evaluate((b) => b === document.activeElement), true)
  const frames = page.locator('[data-workspace]').getByRole('button', { name: /^Slide \d+$/ })
  const framesBefore = await frames.count()
  await page.keyboard.press('Backspace')
  expectEqual('Backspace in the panel deletes no slide', await frames.count(), framesBefore)
  await panel.getByLabel('Width (px)').fill('1200')
  await panel.getByLabel('Height (px)').fill('4000')
  await page.keyboard.press('Enter')
  await panel.getByRole('alert').waitFor()
  expectEqual('a refused size can neither resize nor copy', `${await panel.getByRole('button', { name: 'Resize this carousel' }).isDisabled()} ${await panel.getByRole('button', { name: 'Create a new carousel' }).isDisabled()}`, 'true true')
  await shots(page, 'custom-size-invalid')
  await panel.getByLabel('Height (px)').fill('2100')
  // Leaving the pair of fields picks them too.
  await page.keyboard.press('Tab')
  await panel.getByText('Not accepted by Instagram and TikTok.').waitFor()
  await shots(page, 'custom-size')
  await page.keyboard.press('Escape')
  await panel.waitFor({ state: 'hidden' })
  expectEqual('trying sizes and closing the panel changes nothing', untouched(), true)
  // Straight from the field to the button, as a mouse goes.
  await openSizes(page)
  await panel.getByLabel('Width (px)').fill('1200')
  await panel.getByLabel('Height (px)').fill('2100')
  await panel.getByRole('button', { name: 'Resize this carousel' }).click()
  await saved('1200x2100')
  await panel.waitFor({ state: 'hidden' })
  expectEqual('the shape control shows the custom size', (await page.getByRole('button', { name: /^Slide shape/ }).textContent())?.trim(), '1200 × 2100')
  await shots(page, 'custom-size-editor')
  await page.getByRole('button', { name: 'Share', exact: true }).click()
  const sheet = page.getByRole('dialog')
  await sheet.getByRole('tab', { name: 'Post' }).click()
  await sheet.getByText("Instagram carousels can't be 1200 × 2100.").first().waitFor()
  await sheet.getByText('TikTok takes slides up to 1080 × 1920, and these are 1200 × 2100.').first().waitFor()
  await shots(page, 'custom-size-share')
  ok('Share says why Instagram and TikTok refuse the custom size')
  await sheet.getByRole('button', { name: 'Close' }).click()
  await sheet.waitFor({ state: 'detached' })
}

/** From Preview on slide 1: a slide at full size, its zoom by click, wheel, pinch, buttons and keys, its paging, and the way back. */
async function verifyFullSize(page: Page, slideCount: number) {
  const feed = page.getByRole('dialog', { name: 'Preview', exact: true })
  const full = page.getByRole('dialog', { name: 'Full-size preview' })
  const view = full.getByRole('group', { name: new RegExp(`of ${slideCount}$`) })
  const slide = view.locator('div > div').first()
  const level = async () => (await full.getByRole('status', { name: 'Zoom level' }).textContent())?.trim()
  const levelIs = (want: string) => until(`the zoom to be ${want}`, async () => ((await level()) === want ? true : null))
  const position = async () => (await full.getByText(new RegExp(`^Slide \\d+ of ${slideCount}$`)).textContent())?.trim()

  // Screenshots flip the window to a phone's size and back; a pointer must wait for the slide to have its size again.
  const shotsThenBack = async (name: string) => {
    const before = (await slide.boundingBox())!.width
    await shots(page, name)
    await until('the slide to have its size back', async () => ((await slide.boundingBox())!.width === before ? true : null))
  }

  const small = (await feed.getByRole('group', { name: `1 of ${slideCount}` }).locator('div').first().boundingBox())!
  await feed.getByRole('button', { name: 'View full size' }).click()
  await full.waitFor()
  await levelIs('100%')
  const fit = (await slide.boundingBox())!
  await shotsThenBack('preview-full-size')

  // A point a quarter into the slide stays under the pointer.
  const at = { x: fit.x + fit.width / 4, y: fit.y + fit.height / 4 }
  await page.mouse.click(at.x, at.y)
  await levelIs('250%')
  const big = (await slide.boundingBox())!
  const under = `${Math.round(((at.x - big.x) / big.width) * 100)} ${Math.round(((at.y - big.y) / big.height) * 100)}`
  await shotsThenBack('preview-full-size-zoomed')
  await page.mouse.down()
  await page.mouse.move(at.x - 60, at.y - 40, { steps: 4 })
  await page.mouse.up()
  const dragged = (await slide.boundingBox())!
  expectEqual(
    'View full size draws the slide larger than Preview, a click zooms to that point, and a drag moves it',
    `${fit.width > small.width * 1.5} ${under} ${Math.round(dragged.x - big.x)} ${Math.round(dragged.y - big.y)} ${await level()}`,
    'true 25 25 -60 -40 250%',
  )

  await page.keyboard.press('Escape')
  await levelIs('100%')
  await page.keyboard.press('+')
  await levelIs('150%')
  await full.getByRole('button', { name: 'Fit' }).click()
  await levelIs('100%')
  await page.mouse.move(at.x, at.y)
  await page.keyboard.down('Control')
  await page.mouse.wheel(0, -50)
  await page.keyboard.up('Control')
  await levelIs('165%')
  await page.keyboard.press('0')
  await levelIs('100%')

  // Two fingers moving from 100px to 200px apart double the size.
  const cdp = await page.context().newCDPSession(page)
  const mid = { x: fit.x + fit.width / 2, y: fit.y + fit.height / 2 }
  const fingers = (apart: number) => [
    { x: mid.x - apart / 2, y: mid.y, id: 1 },
    { x: mid.x + apart / 2, y: mid.y, id: 2 },
  ]
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: fingers(100) })
  for (const apart of [125, 150, 175, 200]) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: fingers(apart) })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await levelIs('200%')
  await cdp.detach()
  ok('Escape, +, Fit, a trackpad pinch, 0 and a two-finger pinch each set the zoom')

  // Paging starts the next slide at its fitted size.
  await full.getByRole('button', { name: 'Next slide' }).click()
  await levelIs('100%')
  const next = await position()
  await full.getByRole('button', { name: `Go to slide ${slideCount}` }).click()
  const last = await position()
  await page.keyboard.press('ArrowRight')
  const past = await position()
  await page.keyboard.press('ArrowLeft')
  const back = await position()
  await page.keyboard.press('Escape')
  // By its label: a role locator already misses a closed dialog that is still in the page.
  await page.getByLabel('Full-size preview').waitFor({ state: 'detached' })
  await feed.getByText(`Slide ${slideCount - 1} of ${slideCount}`, { exact: true }).waitFor({ state: 'attached' })
  expectEqual(
    'its buttons, filmstrip and arrow keys change slides, and one Escape goes back to Preview on the same slide',
    `${next}, ${last}, ${past}, ${back}, ${await feed.count()}`,
    `Slide 2 of ${slideCount}, Slide ${slideCount} of ${slideCount}, Slide ${slideCount} of ${slideCount}, Slide ${slideCount - 1} of ${slideCount}, 1`,
  )
}
