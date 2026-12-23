import { describe, expect, it } from 'vitest'
import { IMAGE_QUALITIES, imageCostMicros, imageSettings, maxImageCostMicros, outputImageTokens } from './image-models'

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
    expect(IMAGE_QUALITIES.map((q) => imageCostMicros(gpt(size, q), undefined))).toEqual(micros)
  })

  it('Nano Banana 3 by resolution', () => {
    expect(['1K', '2K', '4K'].map((r) => imageCostMicros(nano(r), undefined))).toEqual([33_600, 50_400, 113_400])
  })
})

describe('imageCostMicros with reported usage', () => {
  it('prices each kind of OpenAI token, cached input at its own rate', () => {
    const usage = { input_tokens_details: { text_tokens: 100, image_tokens: 1000, cached_tokens_details: { text_tokens: 40, image_tokens: 500 } }, output_tokens: 1449 }
    expect(imageCostMicros(gpt('1024x1024', 'medium'), usage)).toBe(60 * 5 + 40 * 1.25 + 500 * 8 + 500 * 2 + 1449 * 30)
  })

  it('prices Gemini thinking as output text', () => {
    const usage = { promptTokenCount: 10, thoughtsTokenCount: 200, candidatesTokenCount: 1120, candidatesTokensDetails: [{ modality: 'IMAGE', tokenCount: 1120 }] }
    expect(imageCostMicros(nano('1K'), usage)).toBe(10 * 1.5 + 200 * 7.5 + 33_600)
  })

  it('falls back to the published count when the usage has another shape', () => {
    expect(imageCostMicros(nano('1K'), { tokens: 5 })).toBe(33_600)
  })
})

it('holds the published output, a token per prompt byte and an allowance per reference', () => {
  expect(maxImageCostMicros(gpt('1024x1024', 'low'), 'héllo', 2)).toBe(24_720 + 6 * 5 + 14_000 * 8)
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
