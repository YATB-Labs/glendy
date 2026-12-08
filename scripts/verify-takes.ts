// Slide takes for verify:flow (docs/design/slide-takes.md), on the carousel the editor journey edited: open slide 1's
// focus room, ask for takes, see a failed take written again, use a take and undo it. The fake AI server plans and
// writes the takes, and a local Chrome stands in for Browser Run to render each one.
import type { Page } from 'playwright-core'
import { FAKE_AI_PORT } from './fake-ai.ts'
import { type Doc, d1Rows, expectEqual, ok, shots, until } from './verify-harness.ts'

const fakeAi = (path: string) => fetch(`http://localhost:${FAKE_AI_PORT}${path}`, { method: 'POST' })

export async function verifyTakes({ page, base, conversionId, carouselId }: { page: Page; base: string; conversionId: string; carouselId: string }) {
  const row = () => d1Rows(`select revision, doc from carousel where id = '${carouselId}'`)[0]
  const slide1 = () => (JSON.parse(String(row().doc)) as Doc).slides[0]
  const takes = () => d1Rows(`select name, status, attempt, origin from slide_take where carousel_id = '${carouselId}' order by rowid`)
  const region = page.getByRole('region', { name: 'Versions' })
  const card = (name: string) => region.getByRole('button', { name, exact: true })
  const composer = page.getByRole('textbox', { name: /^Message / })

  await fakeAi('/__fake/reset')
  await page.goto(`${base}/carousels/${conversionId}/${carouselId}`)
  await page.locator('[data-canvas]').waitFor()
  const before = slide1()
  await page.getByRole('link', { name: 'Edit this slide' }).click()
  await page.waitForURL(new RegExp(`/carousels/${conversionId}/${carouselId}/slides/${before.id}`))
  await page.getByText('No versions on this slide yet').waitFor()
  await shots(page, 'takes-empty')
  ok('Explore versions on the focused slide opens its focus room, empty, with the app nav hidden')

  await fakeAi('/__fake/take-delay?ms=4000')
  await page.getByRole('button', { name: 'Show me new versions' }).click()
  await page.getByText('Writing…').first().waitFor()
  await region.locator('[data-cursor-layer]').first().waitFor()
  await page.getByRole('region', { name: 'Preview' }).locator('[data-cursor]').waitFor()
  expectEqual('no version is ready while its layers are drawn', await card('Big number').count(), 0)
  await shots(page, 'takes-writing')
  ok("a version being written is drawn layer by layer by Glendy's cursor, on its card and large in the preview")
  for (const name of ['Big number', 'Myth vs fact', 'Checklist']) await card(name).waitFor({ timeout: 60_000 })
  await page.getByText('✓ 3 versions in Round 1').waitFor()
  expectEqual(
    'an open ask makes 3 takes from the slide as it is, saved as the Original, and each is ready',
    JSON.stringify(takes().map((t) => `${t.origin}:${t.name}:${t.status}`)),
    JSON.stringify(['original:Original:ready', 'generated:Big number:ready', 'generated:Myth vs fact:ready', 'generated:Checklist:ready']),
  )
  const kinds = (await (await fetch(`http://localhost:${FAKE_AI_PORT}/__fake/requests`)).json()) as { provider: string; kind?: string }[]
  const calls = kinds.filter((k) => k.provider === 'anthropic-tool').map((k) => k.kind)
  // The takes are written in parallel, so only the plan's place is fixed.
  expectEqual('one plan, then a write and a check for each take', `${calls[0]} ${calls.slice(1).sort().join(',')}`, 'plan check,check,check,take,take,take')
  await shots(page, 'takes-round-1')

  await fakeAi('/__fake/take-delay?ms=0')
  await fakeAi('/__fake/fail-next-take')
  await card('Big number').click()
  await composer.fill('make the number smaller')
  await composer.press('Enter')
  const failed = page.getByRole('button', { name: 'Try again' })
  await failed.waitFor({ timeout: 60_000 })
  await shots(page, 'takes-failed')
  await failed.click()
  await page.getByText('✓ 1 version in Round 2').waitFor({ timeout: 60_000 })
  expectEqual('refining one take makes 1, and Try again writes it again as attempt 2', JSON.stringify(takes().at(-1)), JSON.stringify({ name: 'Big number', status: 'ready', attempt: 2, origin: 'generated' }))

  const revision = Number(row().revision)
  await card('Myth vs fact').click()
  await page.getByRole('button', { name: 'Use this version' }).click()
  await page.getByRole('status').filter({ hasText: 'now uses Myth vs fact' }).waitFor()
  await until('the take in the carousel', () => (Number(row().revision) > revision ? true : null), 15_000)
  const ops = JSON.parse(String(d1Rows(`select ops from carousel_revision where carousel_id = '${carouselId}' and revision = ${revision + 1}`)[0].ops)) as { op: string }[]
  expectEqual('Use this version is one slide.replace revision that keeps the slide id', `${ops.map((o) => o.op).join(',')} ${slide1().id}`, `slide.replace ${before.id}`)
  await page.getByText('Myth vs fact · in use').waitFor()
  await shots(page, 'takes-used')

  await page.getByRole('status').getByRole('button', { name: 'Undo' }).click()
  await until('the undo', () => (JSON.stringify(slide1()) === JSON.stringify(before) ? true : null), 15_000)
  await page.getByText('Myth vs fact · in use').waitFor({ state: 'detached' })
  ok('Undo puts the slide back as it was, and in use moves back to the Original')

  await page.getByRole('link', { name: 'Tree' }).click()
  await region.getByText('Original', { exact: true }).waitFor()
  await shots(page, 'takes-tree')
  ok('the Tree view draws the same takes from the Original down')

  await page.getByRole('link', { name: '← All slides' }).click()
  await page.locator('[data-canvas]').waitFor()
  ok('All slides goes back to the editor')
}
