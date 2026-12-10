// Save as style for verify:flow (docs/design/styles.md, "Made in glendy"), on the carousel the editor journey edited:
// Share's Save as style tab into a new style and again into the same one, then the style page's Add a carousel into a
// starter style and Remove from style. The slides are the carousel's export, drawn by a local Chrome as Browser Run.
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
  const links = () =>
    d1Rows(
      `select s.title, l.revision, l.slide_ordinals as slides from carousel_style_carousel l join carousel_style s on s.id = l.style_id
       where l.carousel_id = '${carouselId}' order by l.created_at, s.title`,
    )
  const sheet = page.getByRole('dialog')
  const openStyleTab = async () => {
    await page.getByRole('button', { name: 'Share', exact: true }).click()
    await sheet.getByRole('tab', { name: 'Save as style' }).click()
  }

  await openStyleTab()
  expectEqual(
    'Save as style starts on + New style, named after the carousel',
    `${await sheet.getByRole('radio', { name: '+ New style' }).getAttribute('aria-checked')} ${await sheet.getByLabel('Style name').inputValue()} | ${await sheet.getByRole('button', { name: 'Save as a new style' }).isEnabled()}`,
    `true ${name} | true`,
  )
  // Keep every slide but the second, so the style holds a pick.
  await sheet.getByRole('list', { name: 'Slides in order' }).getByRole('button', { name: 'Slide 2', exact: true }).click()
  await shots(page, 'share-style-new')
  await sheet.getByRole('button', { name: 'Save as a new style' }).click()
  await sheet.getByRole('heading', { name: `Saved to ${name}` }).waitFor()
  const kept = Array.from({ length: n }, (_, i) => i).filter((i) => i !== 1)
  expectEqual('one link to a new style named after the carousel, at its revision, with the picked slides', JSON.stringify(links()), JSON.stringify([{ title: name, revision: carousel.revision, slides: JSON.stringify(kept) }]))
  await shots(page, 'share-style-saved')

  await sheet.getByRole('link', { name: 'Open the style' }).click()
  await page.waitForURL(/\/styles\/[^/]+$/)
  const made = page.getByRole('region', { name: 'Made in glendy' })
  const card = made.locator(`[data-made-carousel="${carouselId}"]`)
  // The export of this revision was drawn by the Export block, or draws now.
  await until('the carousel shows its picked slides in the style', async () => ((await card.textContent())?.includes(`${kept.length} slides`) ? true : null), 120_000)
  expectEqual('its slide strip shows the export images', (await card.locator('img').first().getAttribute('src'))?.startsWith('/api/exports/'), true)
  await shots(page, 'style-made-section')

  // Again from Share into the same style; a sheet opens with every slide picked. One link, updated.
  await page.goto(`${base}/carousels/${conversionId}/${carouselId}`)
  await page.locator('[data-canvas]').waitFor()
  await openStyleTab()
  await sheet.getByRole('radio', { name: 'Add to a style' }).click()
  const row = sheet.getByRole('radiogroup', { name: 'Styles' }).getByRole('radio', { name: new RegExp(esc(name)) })
  expectEqual('the style that holds this carousel says Saved', (await row.textContent())?.endsWith('Saved'), true)
  await row.click()
  await shots(page, 'share-style-existing')
  await sheet.getByRole('button', { name: `Save to ${name}` }).click()
  await sheet.getByRole('heading', { name: `Saved to ${name}` }).waitFor()
  expectEqual('saving into the same style again updates the link to every slide', JSON.stringify(links()), JSON.stringify([{ title: name, revision: carousel.revision, slides: null }]))
  await sheet.getByRole('button', { name: 'Close' }).click()

  // From the style page: Add a carousel into a starter style.
  const [starter] = d1Rows(`select id, title from carousel_style where brand_id = '${carousel.brandId}' and starter_slug = 'editorial-guide'`)
  await page.goto(`${base}/styles/${starter.id}`)
  await made.getByRole('button', { name: 'Add a carousel' }).click()
  const pick = page.getByRole('dialog', { name: 'Add a carousel' })
  const choice = pick.getByRole('button', { name: new RegExp(esc(title)) })
  await choice.waitFor()
  await shots(page, 'style-add-carousel')
  await choice.click()
  await pick.waitFor({ state: 'detached' })
  await until('the starter style lists the carousel', async () => ((await card.textContent())?.includes(`${n} slides`) ? true : null))
  expectEqual('the starter style now links the carousel too', links().map((l) => l.title).sort().join(' | '), [name, String(starter.title)].sort().join(' | '))
  await shots(page, 'style-made-added')

  await card.getByRole('button', { name: `More for ${title}` }).click()
  await page.getByRole('menuitem', { name: 'Remove from style' }).click()
  await card.waitFor({ state: 'detached' })
  expectEqual('Remove from style unlinks it from the starter only', links().map((l) => l.title).join(' | '), name)
  expectEqual('the carousel and its export stay after Remove', d1Rows(`select count(*) as n from carousel_export where carousel_id = '${carouselId}' and revision = ${carousel.revision}`)[0].n, 1)
}
