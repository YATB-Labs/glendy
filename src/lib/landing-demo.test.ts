import { existsSync } from 'node:fs'
import { expect, it } from 'vitest'
import { STARTER_STYLES } from '#/server/styles/starter-catalog'
import { liveStatus, type ConversationMessageView, type ConversationPart } from './carousel'
import { CarouselDoc, slidePhotos } from './carousel-doc'
import { DEMO_CAROUSEL, DEMO_MESSAGES, DEMO_POSTS, DEMO_SHOWCASE, coverSrc, demoPhotoSrc, replayFrames } from './landing-demo'
import R2_FILES from './landing-yatb/r2-files.json'
import { YATB_AVATAR, YATB_POSTED, YATB_REELS, YATB_STYLES, YATB_TAKES, YATB_UPLOADS, YATB_VIDEO } from './landing-yatb'

it('makes a carousel the editor and renderer accept', () => {
  expect(CarouselDoc.parse(DEMO_CAROUSEL)).toEqual(DEMO_CAROUSEL)
})

it('bundles every file the snapshot shows: its slides\' photos and its posts\' covers', () => {
  const photos = DEMO_CAROUSEL.slides.flatMap(slidePhotos).map(demoPhotoSrc)
  const files = [...photos, ...DEMO_POSTS.map((p) => coverSrc(p.id))]
  expect(photos.length).toBeGreaterThan(0)
  expect(files.filter((f) => !existsSync(`public${f}`))).toEqual([])
  expect(DEMO_POSTS.map((p) => p.id)).toContain(DEMO_SHOWCASE.postId)
  expect(coverSrc('some-live-post')).toBe('/api/showcase/some-live-post/cover')
})

const stepsOf = (messages: ConversationMessageView[]) => messages.flatMap((m) => m.parts.filter((p): p is Extract<ConversationPart, { type: 'step' }> => p.type === 'step'))

it('replays the draft: each slide written and checked in order, each step under way before done, then the finished draft', () => {
  const frames = replayFrames(DEMO_CAROUSEL, DEMO_MESSAGES)
  const count = DEMO_CAROUSEL.slides.length
  const built = frames.flatMap((f) => f.progress.building?.map((b) => b.index) ?? [])
  expect([...new Set(built)]).toEqual([...Array(count).keys()])
  const checked = frames.map((f) => liveStatus(f.progress).indexOf('checking')).filter((i) => i >= 0)
  expect([...new Set(checked)]).toEqual([...Array(count).keys()])
  // The first step shows with its under-way label and status before the done one.
  const first = frames.map((f) => stepsOf(f.messages)[0]).filter(Boolean)
  expect(first[0]).toMatchObject({ label: 'Looking at your styles', status: 'running' })
  expect(first.at(-1)).toMatchObject({ label: 'Looked at your styles', status: 'done' })
  // No slots before the outline.
  expect(frames[0].progress.plan).toBeNull()
  const last = frames.at(-1)!
  expect(last.done).toBe(true)
  expect(last.progress.slides).toEqual(DEMO_CAROUSEL.slides)
  expect(last.progress.slideStatus).toEqual(Array(count).fill('done'))
  expect(last.messages).toEqual(DEMO_MESSAGES.done)
  expect(frames.every((f) => f.ms > 0)).toBe(true)
})

it('replays a conversation of several turns and ignores steps on slides the carousel no longer has', () => {
  const at = new Date(0)
  const step = (id: string, tool: 'write_slide' | 'move_slide', label: string): ConversationPart => ({ type: 'step', id, tool, label, status: 'done', detail: null })
  const done: ConversationMessageView[] = [
    { seq: 0, role: 'user', createdAt: at, parts: [{ type: 'text', text: 'Make it' }] },
    { seq: 1, role: 'assistant', createdAt: at, parts: [{ type: 'step', id: 'o', tool: 'set_outline', label: 'Wrote the outline: 2 slides', status: 'done', detail: null }, step('a', 'write_slide', 'Wrote slide 1')] },
    { seq: 3, role: 'assistant', createdAt: at, parts: [step('b', 'write_slide', 'Wrote slide 9'), step('c', 'move_slide', 'Moved slide 1 to 2'), { type: 'text', text: 'Done.' }] },
  ]
  const doing = done.map((m) => ({ ...m, parts: m.parts.map((p) => (p.type === 'step' ? { ...p, status: 'running' as const, label: p.label.replace('Wrote', 'Writing') } : p)) }))
  const doc = { ...DEMO_CAROUSEL, slides: DEMO_CAROUSEL.slides.slice(0, 2) }
  const frames = replayFrames(doc, { done, doing })
  expect([...new Set(frames.flatMap((f) => f.progress.building?.map((b) => b.index) ?? []))]).toEqual([0])
  expect(frames.some((f) => stepsOf(f.messages).some((s) => s.label === 'Writing slide 9' && s.status === 'writing'))).toBe(true)
  expect(frames.at(-1)!.messages).toEqual(done)
  expect(frames.at(-1)!.progress.slides).toEqual(doc.slides)
})

// Part 1's files and the starter styles' slides are in R2, put there by scripts/starter-styles-r2.ts; the rest is in public/.
const inR2 = new Set([...Object.keys(R2_FILES), ...STARTER_STYLES.flatMap((s) => s.slides.map((slide) => slide.path))])
const ships = (src: string) => inR2.has(src) || existsSync(`public${src}`)

it('ships the real carousels as valid docs, with every photo they use and every image the demos show', () => {
  for (const { doc, photoSrc } of YATB_TAKES) {
    expect(CarouselDoc.parse(doc)).toEqual(doc)
    const photos = JSON.stringify(doc).match(/ph_[a-z0-9]+/gi) ?? []
    for (const id of photos) expect(ships(photoSrc(id)), id).toBe(true)
  }
  for (const src of [...YATB_REELS, ...YATB_UPLOADS, ...YATB_POSTED, YATB_AVATAR, YATB_VIDEO.src, YATB_VIDEO.poster, ...YATB_STYLES.flatMap((s) => s.slides)]) expect(ships(src), src).toBe(true)
})
