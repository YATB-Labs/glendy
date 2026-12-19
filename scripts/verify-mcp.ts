// The MCP server over real HTTP on a fresh local Worker (port 3149, VERIFY_PORT to change): the 401 challenge,
// initialize, tools/list without retired tools, upload_media (inline and a blocked URL), the board tools on an upload,
// the brand kit and its owner check, and a retired tool rejected. Exits non-zero at the first failed check.
import { readFileSync } from 'node:fs'
import { jpegSize } from '../src/lib/jpeg.ts'
import { startMcpWorker } from './verify-mcp-worker.ts'

const RETIRED = ['add_photo', 'replace_photo', 'update_layer', 'remove_layer', 'move_layer', 'edit_slide', 'list_versions', 'use_version']
let checks = 0
const expect = (ok: boolean, what: string, detail?: unknown) => {
  if (!ok) throw new Error(`FAIL ${what}${detail === undefined ? '' : `: ${JSON.stringify(detail).slice(0, 400)}`}`)
  checks++
  console.log(`✓ ${what}`)
}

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
  console.log(`PASS: ${checks} checks`)
} catch (error) {
  console.error(w.log().split('\n').slice(-30).join('\n'))
  throw error
} finally {
  w.stop()
}
