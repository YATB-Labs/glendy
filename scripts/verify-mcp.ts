// The MCP server over real HTTP on a fresh local Worker (port 3149, VERIFY_PORT to change): the 401 challenge,
// initialize, tools/list without retired tools, upload_media (inline and a blocked URL), the board tools on an upload,
// list_uploads with no brand and with a bad field (its issues), the brand kit and its owner check, a retired tool rejected, the getting-started prompt and guide, and then the /mcp
// page in Chrome. Exits non-zero at the first failed check. VERIFY_MEDIA=<dir> keeps the screenshots and the recording.
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { jpegSize } from '../src/lib/jpeg.ts'
import { siteConfig } from '../src/lib/site.ts'
import { codeSentTo, hydrated, submitWhenTurnstileReady } from './verify-harness.ts'
import { startMcpWorker } from './verify-mcp-worker.ts'

const RETIRED = ['add_photo', 'replace_photo', 'update_layer', 'remove_layer', 'move_layer', 'edit_slide', 'list_versions', 'use_version']
let checks = 0
const expect = (ok: boolean, what: string, detail?: unknown) => {
  if (!ok) throw new Error(`FAIL ${what}${detail === undefined ? '' : `: ${JSON.stringify(detail).slice(0, 400)}`}`)
  checks++
  console.log(`✓ ${what}`)
}

const OUT = process.env.VERIFY_MEDIA ?? join(tmpdir(), 'glendy-verify', `mcp-${Date.now()}`)
mkdirSync(OUT, { recursive: true })

const w = await startMcpWorker(process.env.VERIFY_PORT ?? '3149', 'vm')
try {
  const anon = await fetch(w.mcpUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' }) })
  expect(anon.status === 401 && /^Bearer resource_metadata=/.test(anon.headers.get('www-authenticate') ?? ''), 'no token: 401 with a Bearer resource_metadata challenge', anon.status)

  const init = await w.rpc(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'verify', version: '1' } })
  expect(init.result?.protocolVersion === '2025-06-18', 'initialize answers protocol 2025-06-18', init)

  const names = ((await w.rpc(1, 'tools/list')).result?.tools as { name: string }[]).map((t) => t.name)
  expect(['upload_media', 'get_frame', 'create_carousel', 'update_frame', 'get_brand_kit'].every((n) => names.includes(n)), `tools/list has the board and upload tools (${names.length} tools)`)
  expect(!RETIRED.some((n) => names.includes(n)), 'tools/list has no retired tool', names.filter((n) => RETIRED.includes(n)))

  const png = readFileSync('public/brand/glendy-1024.png').toString('base64')
  const up = await w.call('upload_media', { dataBase64: png, name: 'glendy' })
  expect(up.ok === true && /^as_/.test(String(up.uploadId)) && up.width === 1024 && up.height === 1024 && up.analysis === 'queued', 'upload_media inline PNG: an as_ id, 1024×1024, analysis queued', up)
  const blocked = await w.call('upload_media', { sourceUrl: 'http://localhost:3149/brand/glendy-1024.png' })
  expect(blocked.isError && blocked.error === 'blocked_url', 'upload_media from localhost: isError blocked_url', blocked)

  const carouselId = ((await w.call('create_carousel', { brandId: 'vm_b1', title: 'Verify MCP' })).carousel as { id: string }).id
  const listed = await w.call('list_uploads', { brandId: 'vm_b1', query: null })
  expect((listed.uploads as { uploadId: string }[]).some((u) => u.uploadId === up.uploadId), 'list_uploads lists the upload', listed)
  const firstBrand = await w.call('list_uploads', { limit: 10 })
  expect(firstBrand.ok === true && (firstBrand.uploads as { uploadId: string }[]).some((u) => u.uploadId === up.uploadId), 'list_uploads with no carouselId or brandId lists the first brand', firstBrand)
  const bad = await w.call('list_uploads', { brandId: 'vm_b1', limit: '10' })
  const issue = (bad.issues as { path: string; received: string; expected: string }[] | undefined)?.[0]
  expect(bad.isError && bad.error === 'invalid_input' && issue?.path === 'limit' && issue.received === '"10"' && issue.expected === 'number', 'list_uploads with limit "10": invalid_input names limit, what came and what fits', bad)
  const photo = { type: 'photo', x: 0, y: 0, w: 1, h: 0.5, opacity: 1, photoId: up.uploadId, crop: { cx: 0.5, cy: 0.5, zoom: 1 } }
  const [frameId] = (await w.call('create_frame', { carouselId, frames: [{ layers: [photo] }] })).frameIds as string[]
  const frame = await w.call('get_frame', { carouselId, frameId })
  const layer = (frame.layers as { type: string; photoId?: string }[])[0]
  expect(frame.images[0]?.mimeType === 'image/jpeg' && layer?.type === 'photo' && /^ph_/.test(layer.photoId ?? ''), 'get_frame: a JPEG, and the upload resolved to a ph_ carousel photo', { layer })
  const moved = await w.call('update_frame', { carouselId, frameId, background: '#18181b' })
  expect(moved.ok === true, 'update_frame sets the background', moved)
  const linked = await w.call('update_carousel', { carouselId, ops: [{ op: 'slide.link', slideId: frameId, toIndex: 0, swap: true }] })
  expect(linked.ok === true, 'update_carousel links the frame as slide 1', linked)
  const slide = await w.call('get_frame', { carouselId, slide: 1 })
  const size = jpegSize(Buffer.from(slide.images[0]?.data ?? '', 'base64'))
  expect(slide.frameId === frameId && slide.background === '#18181b' && size?.width === 540 && size.height === 675, 'get_frame slide 1 is that frame, a 540×675 JPEG', { frameId: slide.frameId, size })
  const carousel = await w.call('get_carousel', { carouselId })
  expect(JSON.stringify(carousel.slides).includes(frameId) && JSON.stringify(carousel).includes('"ph_'), 'get_carousel shows the edited slide and its photo', carousel.slides)

  const kit = await w.call('update_brand_kit', { carouselId, colors: ['#548cff', '#18181b'], fonts: ['Inter'] })
  expect(kit.ok === true && JSON.stringify(kit.colors) === '["#548cff","#18181b"]', 'update_brand_kit saves the colors', kit)
  expect(JSON.stringify((await w.call('get_brand_kit', { brandId: 'vm_b1' })).colors) === '["#548cff","#18181b"]', 'get_brand_kit reads them back')
  expect(JSON.stringify((await w.call('get_carousel', { carouselId })).brandKit).includes('#548cff'), 'get_carousel carries the brand kit')
  expect((await w.call('get_brand_kit', { brandId: 'vm_b1' }, 2)).error === 'not_found', "another account reads the kit: not_found")
  expect((await w.call('update_brand_kit', { carouselId, colors: ['#000000'] }, 2)).error === 'not_found', "another account writes the kit: not_found")

  const retired = await w.rpc(1, 'tools/call', { name: 'edit_slide', arguments: {} })
  expect(retired.error?.code === -32602, 'a retired tool (edit_slide) is JSON-RPC -32602', retired)

  expect(['prompts', 'resources', 'tools'].every((c) => c in (init.result?.capabilities as object)), 'initialize advertises tools, prompts and resources', init.result?.capabilities)
  const instructions = String(init.result?.instructions)
  expect(instructions.length < 4000 && instructions.includes('getting_started'), `initialize instructions name getting_started (${instructions.length} characters)`)
  expect(/Image generation: .*burned-in captions.*HTML layers inside the frames/.test(instructions), 'initialize instructions: image generation cleans up the base image, decoration goes in layers')
  const prompts = (await w.rpc(1, 'prompts/list')).result?.prompts as { name: string }[]
  expect(prompts.length === 1 && prompts[0].name === 'getting_started', 'prompts/list has getting_started', prompts)
  const messages = (await w.rpc(1, 'prompts/get', { name: 'getting_started' })).result?.messages as { content: { text: string } }[]
  const script = messages[0].content.text
  expect((await w.rpc(1, 'prompts/get', { name: 'nope' })).error?.code === -32602, 'prompts/get of an unknown prompt is -32602')
  const resources = (await w.rpc(1, 'resources/list')).result?.resources as { uri: string }[]
  const contents = (await w.rpc(1, 'resources/read', { uri: resources[0].uri })).result?.contents as { mimeType: string; text: string }[]
  expect(contents[0].mimeType === 'text/markdown' && contents[0].text.length > instructions.length, `resources/read gives ${resources[0].uri} (${contents[0].text.length} characters)`)
  expect((await w.rpc(1, 'resources/read', { uri: 'glendy://nope' })).error?.code === -32002, 'resources/read of an unknown uri is -32002')

  // The image skill comes with the wallet, and billing is off here. verify:billing-wallet reads it with billing on.
  const skills = await w.rpc(1, 'skills/list')
  expect(Array.isArray(skills.result?.skills) && skills.result.skills.length === 0, 'skills/list is empty while billing is off', skills)

  const d1 = (sql: string) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'DB', '--local', '--persist-to', w.stateDir, '--command', sql], { stdio: 'ignore' })
  d1(`INSERT INTO profile (user_id, display_name, use_case, onboarding_completed_at) VALUES ('vm_u1', 'User 1', 'creator', ${Date.now()})`)
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    const signIn = await browser.newContext()
    const login = await signIn.newPage()
    await login.goto(`${w.base}/login`)
    await hydrated(login, 'button')
    await login.getByRole('button', { name: 'Email me a login code instead' }).click()
    await login.getByLabel('Email').fill('vm-1@example.com')
    const since = w.log().length
    await submitWhenTurnstileReady(login, 'Email me a code')
    await login.getByLabel('Code').fill(await codeSentTo(w.log, 'vm-1@example.com', since))
    await login.getByRole('button', { name: 'Log in' }).click()
    await login.waitForURL((url) => url.pathname !== '/login')

    const size = { width: 1280, height: 1000 }
    const context = await browser.newContext({ storageState: await signIn.storageState(), viewport: size, recordVideo: { dir: OUT, size } })
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: w.base })
    const page = await context.newPage()
    const clipboard = () => page.evaluate(() => navigator.clipboard.readText())
    const shot = (name: string) => page.screenshot({ path: join(OUT, `${name}.png`), fullPage: true })
    const consent = '/oauth/authorize?client_id=nope&state=kept'
    await page.goto(`${w.base}/login?${new URLSearchParams({ next: consent })}`)
    await page.waitForURL((url) => url.pathname !== '/login')
    expect(new URL(page.url()).pathname === '/oauth/authorize' && page.url().includes('state=kept'), 'a login link opened while signed in goes on to the consent page', page.url())
    await page.goto(`${w.base}/login?${new URLSearchParams({ next: 'https://evil.example/oauth/authorize?x=1' })}`)
    await page.waitForURL((url) => url.pathname !== '/login')
    expect(page.url() === `${w.base}/mcp`, 'a login link to another site goes to /mcp instead, with no agent connected', page.url())
    await page.goto(`${w.base}/mcp`)
    await hydrated(page, 'button')
    const section = page.getByRole('region', { name: 'Connect an agent' })
    expect((await section.getByRole('tab').count()) === 0 && (await section.getByRole('button', { name: 'Copy prompt' }).count()) === 1, 'one prompt for every agent, and no app to pick')
    await shot('mcp-not-connected')
    await section.getByRole('button', { name: 'Copy prompt' }).click()
    expect((await clipboard()).includes('verify_connection'), 'the prompt has the agent call verify_connection', await clipboard())
    await section.getByText('Signed in. Waiting for your agent to run the connection check…').waitFor()
    const [first, again] = [await w.call('verify_connection', {}), await w.call('verify_connection', {})]
    expect(first.ok === true && first.connected === true && again.ok === true, 'verify_connection answers, and again the same', { first, again })
    await page.getByRole('heading', { name: 'New to glendy?' }).waitFor({ timeout: 15_000 })
    expect(true, 'once an agent is connected, the page shows the first-session prompt')
    const done = page.getByRole('region', { name: 'New to glendy?' })
    const [connectBox, startBox] = [await section.boundingBox(), await done.boundingBox()]
    expect(
      Boolean(connectBox && startBox && connectBox.y < startBox.y),
      'Connect an agent comes before New to glendy?',
      { connectY: connectBox?.y, startY: startBox?.y },
    )
    expect((await section.locator('pre').textContent())!.startsWith('Connect yourself to') && (await section.getByRole('status').count()) === 0, 'once connected, the same section stays to connect another agent, and waits for none')
    const tutorial = page.getByRole('region', { name: 'Video tutorial' })
    const [players, soon] = [await tutorial.locator('iframe, video').count(), await tutorial.getByText('Coming soon').count()]
    expect(siteConfig.tutorialVideoUrl ? players === 1 && soon === 0 : players === 0 && soon === 1, `the video tutorial shows ${siteConfig.tutorialVideoUrl ? 'its player' : 'Coming soon and no player'}`, { players, soon })

    d1(`INSERT INTO mcp_oauth_client (id, name, redirect_uris) VALUES ('vm_claude', 'Claude', '["http://127.0.0.1:9999/cb"]')`)
    d1(
      `INSERT INTO mcp_oauth_grant (id, user_id, client_id, redirect_host, scope, resource, access_token_hash, access_expires_at, refresh_token_hash, refresh_expires_at, verified_at) VALUES ('vm_claude', 'vm_u1', 'vm_claude', '127.0.0.1:9999', 'mcp', '${w.mcpUrl}', 'vm_claude', ${Date.now() + 3600_000}, 'vm_clauder', ${Date.now() + 3600_000}, 1)`,
    )
    await page.getByRole('button', { name: 'Disconnect' }).nth(1).waitFor({ timeout: 15_000 })
    expect(true, 'a second agent shows up in Connected agents without a reload')
    await done.getByRole('button', { name: 'Copy prompt' }).click()
    const copied = await clipboard()
    expect(copied.startsWith("I'm new to glendy.") && script.startsWith(copied) && contents[0].text.includes(copied), 'connected: it copies the prompt that getting_started and the guide carry', copied)
    expect((await done.getByRole('link').count()) + (await section.getByRole('link').count()) === 0, 'there is no link into an AI app')
    await shot('mcp-connected')
    await done.getByRole('button', { name: 'Show all' }).click()
    await done.getByText('never post without my OK.').waitFor()
    await done.getByRole('button', { name: 'Show less' }).click()
    await page.setViewportSize({ width: 390, height: 844 })
    await shot('mcp-phone')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the page has no sideways scroll at 390px')
    await context.close()
  } catch (error) {
    await browser.contexts().at(-1)?.pages()[0]?.screenshot({ path: join(OUT, 'failure.png') })
    throw error
  } finally {
    await browser.close()
  }
  console.log(`PASS: ${checks} checks (${OUT})`)
} catch (error) {
  console.error(w.log().split('\n').slice(-30).join('\n'))
  throw error
} finally {
  w.stop()
}
