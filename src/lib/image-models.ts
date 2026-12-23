// The image models generate_image offers, what each accepts, and the providers' list prices, with no markup. Money is in
// microdollars ($1 = 1,000,000), so a price per million tokens is also the microdollars per token.
// Prices and token counts checked 2026-12-23:
//   https://developers.openai.com/api/docs/pricing
//   https://developers.openai.com/api/docs/guides/image-generation (output tokens: its GptImageTokenCalculator)
//   https://ai.google.dev/gemini-api/docs/pricing
import { z } from 'zod'

/** Cloudflare AI Gateway catalog ids. */
export const GPT_IMAGE_MODELS = ['openai/gpt-image-2.6-sunburst', 'openai/gpt-image-2.6-flare'] as const
export const NANO_BANANA = 'google/nano-banana-3'
export const IMAGE_MODELS = [...GPT_IMAGE_MODELS, NANO_BANANA] as const
export type ImageModel = (typeof IMAGE_MODELS)[number]

export const IMAGE_MODEL_NAME: Record<ImageModel, string> = {
  'openai/gpt-image-2.6-sunburst': 'GPT-Image-2.6 Sunburst',
  'openai/gpt-image-2.6-flare': 'GPT-Image-2.6 Flare',
  'google/nano-banana-3': 'Nano Banana 3',
}

export const IMAGE_QUALITIES = ['low', 'medium', 'high', 'xhigh', 'max'] as const
export const IMAGE_ASPECTS = ['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9'] as const
export const IMAGE_RESOLUTIONS = ['1K', '2K', '4K'] as const
export const IMAGE_FORMATS = ['jpeg', 'png'] as const

export type ImageError = 'refused' | 'generation_failed'

const isSize = (size: string) => {
  const [w, h] = size.split('x').map(Number)
  const long = Math.max(w, h)
  return w % 16 === 0 && h % 16 === 0 && long <= 3840 && long <= 3 * Math.min(w, h) && w * h >= 655_360 && w * h <= 8_294_400
}

const outputFormat = z.enum(IMAGE_FORMATS).default('jpeg')

// No `auto` size or quality: the most an image can cost has to be known before it is made.
export const imageSettings = z.discriminatedUnion('model', [
  z.strictObject({
    model: z.enum(GPT_IMAGE_MODELS),
    size: z.string().regex(/^\d{3,4}x\d{3,4}$/).refine(isSize).default('1024x1024'),
    quality: z.enum(IMAGE_QUALITIES).default('medium'),
    outputFormat,
  }),
  z.strictObject({
    model: z.literal(NANO_BANANA),
    aspectRatio: z.enum(IMAGE_ASPECTS).default('1:1'),
    resolution: z.enum(IMAGE_RESOLUTIONS).default('1K'),
    outputFormat,
  }).refine((s) => s.resolution !== '4K' || s.outputFormat === 'jpeg', { path: ['outputFormat'], error: '4K takes jpeg only: a PNG that large is over the size an upload can have' }),
])
export type ImageSettings = z.infer<typeof imageSettings>

type Tokens = { text: number; cachedText: number; image: number; cachedImage: number; outputText: number; outputImage: number }

const GPT_IMAGE_PRICE: Tokens = { text: 5, cachedText: 1.25, image: 8, cachedImage: 2, outputText: 0, outputImage: 30 }
const PRICE: Record<ImageModel, Tokens> = {
  'openai/gpt-image-2.6-sunburst': GPT_IMAGE_PRICE,
  'openai/gpt-image-2.6-flare': GPT_IMAGE_PRICE,
  // Google lists no cached price for this model, and bills its thinking as output text.
  'google/nano-banana-3': { text: 1.5, cachedText: 1.5, image: 1.5, cachedImage: 1.5, outputText: 7.5, outputImage: 30 },
}

/** How many reference pictures each model takes. */
export const MAX_REFERENCES: Record<ImageModel, number> = { 'openai/gpt-image-2.6-sunburst': 16, 'openai/gpt-image-2.6-flare': 16, 'google/nano-banana-3': 14 }

// Neither provider publishes how many tokens a reference picture is for these models, so the hold allows for the most in
// their nearest published rule: OpenAI's for gpt-image-1 at high fidelity, and Google's for a picture it upsamples.
const REFERENCE_TOKENS: Record<ImageModel, number> = { 'openai/gpt-image-2.6-sunburst': 7000, 'openai/gpt-image-2.6-flare': 7000, 'google/nano-banana-3': 1120 }

// OpenAI's calculator. `scale` is in tenths, so the products stay whole numbers until the last division.
const QUALITY = { low: { base: 16, scale: 42 }, medium: { base: 24, scale: 33 }, high: { base: 48, scale: 10 }, xhigh: { base: 64, scale: 10 }, max: { base: 96, scale: 10 } }
const RESOLUTION_TOKENS = { '1K': 1120, '2K': 1680, '4K': 3780 }

const roundHalfEven = (x: number) => (x % 1 === 0.5 ? 2 * Math.round(x / 2) : Math.round(x))

/** The output tokens the provider publishes for one image with these settings. */
export function outputImageTokens(settings: ImageSettings): number {
  if (settings.model === NANO_BANANA) return RESOLUTION_TOKENS[settings.resolution]
  const [w, h] = settings.size.split('x').map(Number)
  const { base, scale } = QUALITY[settings.quality]
  const grid = base * roundHalfEven((base * Math.min(w, h)) / Math.max(w, h))
  return Math.ceil((Math.ceil((grid * (2_000_000 + w * h)) / 4_000_000) * scale) / 10)
}

const costOf = (model: ImageModel, tokens: Partial<Tokens>) => Object.entries(tokens).reduce((sum, [kind, n]) => sum + n * PRICE[model][kind as keyof Tokens], 0)

/**
 * The most an image is charged: its output, a token for every byte of the prompt, and an allowance for each reference.
 * Google publishes no limit for the thinking tokens it can report, so what they add beyond this is not charged.
 */
export function maxImageCostMicros(settings: ImageSettings, prompt: string, references: number): number {
  const { model } = settings
  return Math.ceil(costOf(model, { text: new TextEncoder().encode(prompt).length, image: references * REFERENCE_TOKENS[model], outputImage: outputImageTokens(settings) }))
}

const count = z.number().int().nonnegative()
const split = z.object({ text_tokens: count.default(0), image_tokens: count.default(0) })
// The Images API's usage, and the Gemini API's.
const openaiUsage = z.object({ input_tokens_details: split.extend({ cached_tokens_details: split.optional() }), output_tokens: count })
const geminiUsage = z.object({
  promptTokenCount: count,
  thoughtsTokenCount: count.default(0),
  candidatesTokenCount: count,
  candidatesTokensDetails: z.array(z.object({ modality: z.string(), tokenCount: count })),
})

function usageTokens(model: ImageModel, usage: unknown): Partial<Tokens> | null {
  if (model === NANO_BANANA) {
    const { data } = geminiUsage.safeParse(usage)
    if (!data) return null
    const outputImage = data.candidatesTokensDetails.filter((d) => d.modality === 'IMAGE').reduce((sum, d) => sum + d.tokenCount, 0)
    return { text: data.promptTokenCount, outputImage, outputText: data.candidatesTokenCount - outputImage + data.thoughtsTokenCount }
  }
  const { data } = openaiUsage.safeParse(usage)
  if (!data) return null
  const { text_tokens: text, image_tokens: image, cached_tokens_details: cached } = data.input_tokens_details
  const cachedText = cached?.text_tokens ?? 0
  const cachedImage = cached?.image_tokens ?? 0
  return { text: text - cachedText, cachedText, image: image - cachedImage, cachedImage, outputImage: data.output_tokens }
}

/**
 * What a finished image costs. With the provider's usage, exactly those tokens. Without it (the AI Gateway catalog
 * documents none), only the published output tokens: the prompt and the references can't be counted, so they are free.
 */
export function imageCostMicros(settings: ImageSettings, usage: unknown): number {
  return Math.floor(costOf(settings.model, usageTokens(settings.model, usage) ?? { outputImage: outputImageTokens(settings) }))
}
