// Save as style for verify:flow (docs/design/styles.md, "Made in glendy"), on the carousel the editor journey edited:
// Share's Save as style checklist into a new style and a starter style in one save, then reopened to see Saved and to
// uncheck one, then the style page's Add a carousel into the starter style and Remove from style. The slides are the
// carousel's export, drawn by a local Chrome as Browser Run.
import type { Page } from 'playwright-core'
import { d1Rows, expectEqual, shots, until } from './verify-harness.ts'

type Ids = { page: Page; base: string; conversionId: string; carouselId: string }

export async function verifyShareStyle({ page, base, conversionId, carouselId }: Ids) {
  await page.goto(`${base}/carousels/${conversionId}/${carouselId}`)
  await page.locator('[data-canvas]').waitFor()
  const [carousel] = d1Rows(`select revision, json_extract(doc, '$.title') as title, brand_id as brandId, json_array_length(doc, '$.slides') as n from carousel where id = '${carouselId}'`)
  const n = Number(carousel.n)
  const title = String(carousel.title)
  // A style's name holds MAX_TITLE (60) characters, so Save as style starts with the carousel title cut to that.
  const name = title.slice(0, 60)
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const [starter] = d1Rows(`select id, title from carousel_style where brand_id = '${carousel.brandId}' and starter_slug = 'editorial-guide'`)
  const starterTitle = String(starter.title)
  const links = () =>
    d1Rows(
      `select s.title, l.slide_ordinals as slides from carousel_style_carousel l join carousel_style s on s.id = l.style_id
       where l.carousel_id = '${carouselId}' order by s.title`,
    )
  const sheet = page.getByRole('dialog')
  const openStyleTab = async () => {
    await page.getByRole('button', { name: 'Share', exact: true }).click()
    await sheet.getByRole('tab', { name: 'Save as style' }).click()
  }
  const slide2 = () => sheet.getByRole('list', { name: 'Slides in order' }).getByRole('button', { name: 'Slide 2', exact: true })
  const save = sheet.getByRole('button', { name: 'Save to selected styles' })
  const row = (title: string) => sheet.getByRole('checkbox', { name: new RegExp(esc(title)) })
  const kept = Array.from({ length: n }, (_, i) => i).filter((i) => i !== 1)

  await openStyleTab()
  await sheet.getByRole('checkbox', { name: 'New style' }).waitFor() // the styles load after the tab opens
  expectEqual('nothing is selected at first, so Save is disabled', `${await sheet.getByText('0 selected').isVisible()} | ${await save.isEnabled()}`, 'true | false')
  // + New style becomes a checked row named after the carousel; a starter style is ticked beside it.
  await sheet.getByRole('checkbox', { name: 'New style' }).click()
  expectEqual('+ New style turns into a name field filled with the carousel title', await sheet.getByRole('textbox', { name: 'Style name' }).inputValue(), name)
  await row(starterTitle).click()
  expectEqual('two styles are selected', await sheet.getByText('2 selected').isVisible(), true)
  await slide2().click() // keep every slide but the second, so the styles hold a pick
  await shots(page, 'share-style-multi')
  await save.click()
  await sheet.getByRole('heading', { name: 'Saved to 2 styles' }).waitFor()
  expectEqual(
    'one link to each style, with the picked slides',
    JSON.stringify(links()),
    JSON.stringify([{ title: starterTitle, slides: JSON.stringify(kept) }, { title: name, slides: JSON.stringify(kept) }].sort((x, y) => (x.title < y.title ? -1 : 1))),
  )
  await shots(page, 'share-style-saved')

  await sheet.getByRole('link', { name: new RegExp(esc(name)) }).click()
  await page.waitForURL(/\/styles\/[^/]+$/)
  const made = page.getByRole('region', { name: 'Made in glendy' })
  const card = made.locator(`[data-made-carousel="${carouselId}"]`)
  // The carousel's export was drawn by the Export block, or draws now.
  await until('the carousel shows its picked slides in the style', async () => ((await card.textContent())?.includes(`${kept.length} slides`) ? true : null), 120_000)
  expectEqual('its slide strip shows the export images', (await card.locator('img').first().getAttribute('src'))?.startsWith('/api/exports/'), true)
  await shots(page, 'style-made-section')

  // Reopened: both styles say Saved and are checked. With the same slides picked as saved, Save has nothing to do.
  await page.goto(`${base}/carousels/${conversionId}/${carouselId}`)
  await page.locator('[data-canvas]').waitFor()
  await openStyleTab()
  await slide2().click()
  await until('the saved styles are checked and say Saved', async () => ((await row(name).getAttribute('aria-checked')) === 'true' && (await row(starterTitle).textContent())?.includes('Saved') ? true : null))
  expectEqual('2 are selected and Save has nothing to change', `${await sheet.getByText('2 selected').isVisible()} | ${await save.isEnabled()}`, 'true | false')
  // Unchecking takes the carousel out of that style on Save.
  await row(starterTitle).click()
  expectEqual('an unchecked saved style says it comes out', (await row(starterTitle).textContent())?.includes('Comes out when you save'), true)
  await shots(page, 'share-style-uncheck')
  await save.click()
  await sheet.getByRole('heading', { name: `Took it out of ${starterTitle}` }).waitFor()
  expectEqual('only the first style still links the carousel', JSON.stringify(links()), JSON.stringify([{ title: name, slides: JSON.stringify(kept) }]))
  await sheet.getByRole('button', { name: 'Close' }).click()

  // From the style page: Add a carousel into a starter style.
  await page.goto(`${base}/styles/${starter.id}`)
  await made.getByRole('button', { name: 'Add a carousel' }).click()
  const pick = page.getByRole('dialog', { name: 'Add a carousel' })
  const choice = pick.getByRole('button', { name: new RegExp(esc(title)) })
  await choice.waitFor()
  await shots(page, 'style-add-carousel')
  await choice.click()
  await pick.waitFor({ state: 'detached' })
  await until('the starter style lists the carousel', async () => ((await card.textContent())?.includes(`${n} slides`) ? true : null))
  expectEqual('the starter style now links the carousel too', links().map((l) => l.title).sort().join(' | '), [name, starterTitle].sort().join(' | '))
  await shots(page, 'style-made-added')

  await card.getByRole('button', { name: `More for ${title}` }).click()
  await page.getByRole('menuitem', { name: 'Remove from style' }).click()
  await card.waitFor({ state: 'detached' })
  expectEqual('Remove from style unlinks it from the starter only', links().map((l) => l.title).join(' | '), name)
  expectEqual('the carousel and its export stay after Remove', d1Rows(`select count(*) as n from carousel_export where carousel_id = '${carouselId}' and revision = ${carousel.revision}`)[0].n, 1)
  // The next block starts in the editor, where this one began.
  await page.goto(`${base}/carousels/${conversionId}/${carouselId}`)
  await page.locator('[data-canvas]').waitFor()
}
