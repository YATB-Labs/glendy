// raw captures -> content/changelog/v1-0/*.webp. 1600px is 2x the changelog's column.
// Usage: copy to the repo root, then node encode.mjs [name …]
import sharp from 'sharp'
import { mkdirSync } from 'node:fs'
const out = 'content/changelog/v1-0'
mkdirSync(out, { recursive: true })
const raw = '.pr-artifacts/capture/raw'
const jobs = {
  editor: sharp(`${raw}/editor.png`).resize({ width: 1600 }),
  'connect-agent': sharp(`${raw}/mcp.png`),
  'feed-preview': sharp(`${raw}/preview.png`),
  'content-calendar': sharp(`${raw}/calendar.png`).resize({ width: 1600 }),
}
for (const [name, image] of Object.entries(jobs)) {
  if (process.argv.length > 2 && !process.argv.includes(name)) continue
  const { width, height, size } = await image.webp({ quality: 90, smartSubsample: true, effort: 6 }).toFile(`${out}/${name}.webp`)
  console.log(`${name}.webp ${width}x${height} ${(size / 1024).toFixed(0)} KB`)
}
