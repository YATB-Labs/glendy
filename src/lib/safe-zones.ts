// Neutral feed-preview safe-zone geometry and helpers. Band fractions are approximate neutral guides (not exact
// platform specs, which shift across devices and app versions) kept here so they are easy to tune or reuse.
import { ASPECT_RATIO, type Aspect } from '#/lib/carousel-doc'

export const PREVIEW_PLATFORMS = ['tiktok', 'instagram'] as const
export type PreviewPlatform = (typeof PREVIEW_PLATFORMS)[number]

export type SafeZoneBand = {
  id: 'top' | 'right' | 'bottom'
  /** Fractions of the full-screen phone viewport (0..1). */
  top: number
  left: number
  width: number
  height: number
}

// shortcut: approximate neutral viewport fractions for full-screen vertical feeds; re-check as mobile layouts shift.
export const TIKTOK_SAFE_ZONES: readonly SafeZoneBand[] = [
  { id: 'top', top: 0, left: 0, width: 1, height: 0.1 },
  { id: 'right', top: 0.48, left: 0.84, width: 0.16, height: 0.3 },
  { id: 'bottom', top: 0.78, left: 0, width: 1, height: 0.22 },
]

/** Instagram carousels require an aspect ratio >= 4:5 (0.8), so 9:16 is rejected at publish time. */
export const instagramSupportsAspect = (aspect: Aspect) => aspect !== '9:16'

/** Picks the most relevant initial platform for the current carousel shape and active accounts. */
export function defaultPreviewPlatform(aspect: Aspect, activePlatforms: readonly string[]): PreviewPlatform {
  if (aspect === '9:16') return 'tiktok'
  if (activePlatforms.length > 0 && activePlatforms.every((p) => p === 'tiktok')) return 'tiktok'
  return 'instagram'
}

/** Fits a slide of `aspect` inside a viewport without stretching or cropping. */
export function fitSlideSize(viewportWidth: number, viewportHeight: number, aspect: Aspect): { width: number; height: number } {
  if (viewportWidth <= 0 || viewportHeight <= 0) return { width: 0, height: 0 }
  const ratio = ASPECT_RATIO[aspect]
  const width = Math.min(viewportWidth, viewportHeight * ratio)
  return { width, height: width / ratio }
}

/** Clamps a slide index to valid bounds for `count` slides. */
export function clampSlideIndex(index: number, count: number): number {
  if (count <= 0 || !Number.isFinite(index)) return 0
  return Math.max(0, Math.min(count - 1, Math.round(index)))
}

/** Resolves the caption to display for a platform: uses the account's caption when unambiguous, else the shared caption. */
export function resolvePreviewCaption(
  platform: PreviewPlatform,
  sharedCaption: string,
  active: readonly { platform: string; caption: string }[],
): string {
  const matching = active.filter((a) => a.platform === platform)
  if (matching.length === 1) return matching[0].caption
  if (matching.length > 1 && matching.every((a) => a.caption === matching[0].caption)) return matching[0].caption
  return sharedCaption
}

/** Resolves the account label for a platform when unambiguous; otherwise null so the preview draws a neutral bar. */
export function resolvePreviewAccount(
  platform: PreviewPlatform,
  active: readonly { platform: string; name: string }[],
): string | null {
  const matching = active.filter((a) => a.platform === platform)
  if (matching.length === 1) return matching[0].name
  if (matching.length > 1 && matching.every((a) => a.name === matching[0].name)) return matching[0].name
  return null
}

/**
 * Fraction of a 9:16 slide cropped off top and bottom when framed in Instagram's tallest carousel ratio (4:5).
 * Returns 0 for aspects Instagram accepts.
 */
export function instagramCropFraction(aspect: Aspect): number {
  if (instagramSupportsAspect(aspect)) return 0
  // At fixed width, height is 1/ratio. A 4:5 window keeps (ASPECT_RATIO['9:16'] / ASPECT_RATIO['4:5']) of the height.
  const kept = ASPECT_RATIO[aspect] / ASPECT_RATIO['4:5']
  return (1 - kept) / 2
}
