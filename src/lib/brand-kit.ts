import { z } from 'zod'
import { FONTS } from './fonts'

export type FontName = (typeof FONTS)[number]

export const MAX_BRAND_COLORS = 12
export const MAX_BRAND_FONTS = 6

export const BrandColor = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^#[0-9a-f]{6}$/, 'Use a 6-digit hex color like #548cff')

export const BrandFont = z.enum(FONTS)

export const BrandKitSchema = z.object({
  colors: z.array(BrandColor).max(MAX_BRAND_COLORS),
  fonts: z.array(BrandFont).max(MAX_BRAND_FONTS),
})

export type BrandKit = z.infer<typeof BrandKitSchema>

export const EMPTY_BRAND_KIT: BrandKit = { colors: [], fonts: [] }

export function dedupe<T>(items: readonly T[]): T[] {
  return [...new Set(items)]
}

/** Brand colors first (deduped), followed by any default swatches not already in the brand kit. */
export function mergeSwatches(brandColors: readonly string[], defaults: readonly string[]): { brand: string[]; rest: string[] } {
  const brand = dedupe(brandColors)
  const seen = new Set(brand)
  const rest = defaults.filter((c) => !seen.has(c))
  return { brand, rest }
}

/** Brand fonts first (marked `brand: true`), followed by the rest of the catalog. */
export function orderFonts(brandFonts: readonly FontName[]): { font: FontName; brand: boolean }[] {
  const brand = dedupe(brandFonts)
  const seen = new Set<FontName>(brand)
  return [...brand.map((font) => ({ font, brand: true })), ...FONTS.filter((font) => !seen.has(font)).map((font) => ({ font, brand: false }))]
}

/** One-line summary for Glendy's drafting context, or null when the brand kit is empty. */
export function brandKitPromptLine(kit: BrandKit): string | null {
  const parts: string[] = []
  if (kit.colors.length > 0) parts.push(`colors ${kit.colors.join(', ')}`)
  if (kit.fonts.length > 0) parts.push(`fonts ${kit.fonts.join(', ')}`)
  if (parts.length === 0) return null
  return `Brand kit: ${parts.join('; ')}. Prefer these unless the creator's request or chosen style specifies otherwise.`
}
