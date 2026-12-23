import { describe, expect, it } from 'vitest'
import { IMAGE_QUALITIES, imageHoldMicros, imageSettings, outputCostMicros, outputImageTokens } from './image-models'

const gpt = (size: string, quality: string) => imageSettings.parse({ model: 'openai/gpt-image-2.6-flare', size, quality })
const nano = (resolution: string) => imageSettings.parse({ model: 'google/nano-banana-3', resolution })

describe('list prices', () => {
  // OpenAI's calculator, checked 2026-12-23: low, medium, high, xhigh, max.
  it.each([
    ['1024x1024', [824, 1449, 1756, 3122, 7024], [24_720, 43_470, 52_680, 93_660, 210_720]],
    ['1536x1024', [664, 1132, 1372, 2459, 5488], [19_920, 33_960, 41_160, 73_770, 164_640]],
    ['1024x1536', [664, 1132, 1372, 2459, 5488], [19_920, 33_960, 41_160, 73_770, 164_640]],
    ['2048x2048', [1668, 2944, 3568, 6343, 14_272], [50_040, 88_320, 107_040, 190_290, 428_160]],
  ])('GPT Image at %s', (size, tokens, micros) => {
    expect(IMAGE_QUALITIES.map((q) => outputImageTokens(gpt(size, q)))).toEqual(tokens)
    expect(IMAGE_QUALITIES.map((q) => outputCostMicros(gpt(size, q)))).toEqual(micros)
  })

  it('Nano Banana 3 by resolution', () => {
    expect(['1K', '2K', '4K'].map((r) => outputCostMicros(nano(r)))).toEqual([33_600, 50_400, 113_400])
  })
})

// What AI Gateway charged for real images on 2026-12-23, in dollars, with references as large as Glendy sends them.
it.each([
  ['GPT, a one-letter prompt', gpt('1024x1024', 'low'), 'x', 0, 0.024755],
  ['GPT, a square reference', gpt('1024x1024', 'low'), 'Turn this into a watercolor', 1, 0.036993],
  ['GPT, 16 references', gpt('1024x1024', 'low'), 'Turn this into a watercolor', 16, 0.220263],
  ['GPT, high, a 4:5 reference', gpt('1024x1280', 'high'), 'Turn this into a watercolor', 1, 0.056875],
  ['Nano Banana 3', nano('1K'), 'A single green pear on a white table', 0, 0.0355245],
  ['Nano Banana 3, 14 references', nano('1K'), 'Turn this into a watercolor', 14, 0.059775],
  ['Nano Banana 3, a puzzle to think about', nano('1K'), 'Work out who owns the fish, then draw the solution', 0, 0.053127],
])('holds enough for a real call: %s', (_, settings, prompt, references, usd) => {
  const hold = imageHoldMicros(settings, prompt, references)
  expect(hold).toBeGreaterThanOrEqual(usd * 1e6)
  expect(hold).toBeLessThan(usd * 1e6 + 62_000)
})

describe('imageSettings', () => {
  it.each(['1000x1000', '512x512', '3856x2048', '3072x1008', '3840x2176', 'auto'])('refuses size %s', (size) => {
    expect(imageSettings.safeParse({ model: 'openai/gpt-image-2.6-flare', size }).success).toBe(false)
  })

  it('refuses the other provider’s settings instead of ignoring them', () => {
    expect(imageSettings.safeParse({ model: 'google/nano-banana-3', quality: 'low' }).success).toBe(false)
    expect(imageSettings.safeParse({ model: 'openai/gpt-image-2.6-flare', resolution: '4K' }).success).toBe(false)
  })
})
