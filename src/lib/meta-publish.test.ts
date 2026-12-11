import { describe, expect, it } from 'vitest'
import { facebookProblem, instagramProblem } from './meta-publish'

const image = (width: number, height: number, sizeBytes = 1) => ({ kind: 'image' as const, sizeBytes, durationMs: null, width, height })
const video = (durationMs: number, sizeBytes = 1) => ({ kind: 'video' as const, sizeBytes, durationMs, width: 1080, height: 1920 })

describe('instagramProblem', () => {
  it.each([
    ['a 4:5 photo', image(1080, 1350), null],
    ['a 1.91:1 photo', image(1910, 1000), null],
    ['a photo taller than 4:5', image(1080, 1920), 'bad_aspect_ratio'],
    ['a photo wider than 1.91:1', image(2000, 1000), 'bad_aspect_ratio'],
    ['a photo over 8 MB', image(1080, 1350, 8 * 1024 ** 2 + 1), 'file_too_large'],
    ['a 3-second Reel', video(3000), null],
    ['a Reel under 3 seconds', video(2999), 'video_too_short'],
    ['a Reel over 15 minutes', video(15 * 60_000 + 1), 'video_too_long'],
    ['a Reel over 300 MB', video(10_000, 300 * 1024 ** 2 + 1), 'file_too_large'],
  ])('%s', (_, file, problem) => {
    expect(instagramProblem(file)).toBe(problem)
  })
})

describe('facebookProblem', () => {
  it.each([
    ['a photo', image(1080, 1920), null],
    ['a 3-second Reel', video(3000), null],
    ['a 90-second Reel', video(90_000), null],
    ['a Reel under 3 seconds', video(2999), 'video_too_short'],
    ['a Reel over 90 seconds', video(90_001), 'video_too_long'],
  ])('%s', (_, file, problem) => {
    expect(facebookProblem(file)).toBe(problem)
  })
})
