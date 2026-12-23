// raw captures + Thomas's screenshot -> public/changelog/v1-0/*.webp. 1600px is 2x the changelog's column.
// Usage: copy to the repo root, then node encode.mjs <editor screenshot.png>
import sharp from 'sharp'
import { mkdirSync } from 'node:fs'
const out = 'public/changelog/v1-0'
mkdirSync(out, { recursive: true })
const raw = '.pr-artifacts/capture/raw'
const jobs = {
  // The empty canvas below the frames goes, and with it the cropped zoom control.
  editor: sharp(process.argv[2]).extract({ left: 0, top: 0, width: 1634, height: 1200 }),
  'connect-agent': sharp(`${raw}/mcp.png`),
  'feed-preview': sharp(`${raw}/preview.png`),
  'content-calendar': sharp(`${raw}/calendar.png`).resize({ width: 1600 }),
}
for (const [name, image] of Object.entries(jobs)) {
  const { width, height, size } = await image.webp({ quality: 90, smartSubsample: true, effort: 6 }).toFile(`${out}/${name}.webp`)
  console.log(`${name}.webp ${width}x${height} ${(size / 1024).toFixed(0)} KB`)
}
