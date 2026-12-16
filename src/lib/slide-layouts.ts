import {
  ASPECT_RATIO,
  DEFAULT_FRAME_BACKGROUND,
  DEFAULT_TEXT_LINE_HEIGHT,
  applyAll,
  availableFramePos,
  defaultTextLayer,
  finalSlots,
  findContainer,
  framePos,
  frameSequenceOps,
  newId,
  round,
  type Aspect,
  type CarouselDoc,
  type Op,
  type Slide,
  type TextLayer,
} from '#/lib/carousel-doc'

export const SLIDE_LAYOUTS = [
  { id: 'hook', label: 'Hook' },
  { id: 'title-body', label: 'Title + body' },
  { id: 'list', label: 'Numbered list' },
  { id: 'quote', label: 'Quote' },
  { id: 'cta', label: 'Call to action' },
  { id: 'blank', label: 'Blank' },
] as const

export type SlideLayoutId = (typeof SLIDE_LAYOUTS)[number]['id']
export type SlideLayoutTarget = 'board' | 'final'

export type SlidePalette = {
  background: string
  text: string
  muted: string
  accent: string
  onAccent: string
  font: TextLayer['font']
}

const DEFAULT_ACCENT = '#548cff'
const DEFAULT_FONT: TextLayer['font'] = 'TikTok Sans'

// 9:16 stays inside TikTok's top 10% and bottom 22% safe zones (#/lib/safe-zones).
const SAFE_BANDS: Record<Aspect, { top: number; bottom: number }> = {
  '1:1': { top: 0.1, bottom: 0.9 },
  '4:5': { top: 0.1, bottom: 0.9 },
  '9:16': { top: 0.14, bottom: 0.74 },
}

type LayoutBlock = {
  patch: Partial<Omit<TextLayer, 'type' | 'id' | 'y'>>
  // shortcut: line counts are estimated for the fixed placeholder copy; measure text if layouts ever take custom text.
  lines: number
  gapBefore?: number
}

function parseHex(hex: string): [number, number, number] | null {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return null
  const n = Number.parseInt(m[1], 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

function relativeLuminance(hex: string): number {
  const rgb = parseHex(hex)
  if (!rgb) return 0
  const [r, g, b] = rgb.map((v) => {
    const s = v / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function isChromatic(hex: string): boolean {
  const rgb = parseHex(hex)
  if (!rgb) return false
  return Math.max(...rgb) - Math.min(...rgb) >= 24
}

export function defaultSlidePalette(): SlidePalette {
  return {
    background: DEFAULT_FRAME_BACKGROUND,
    text: '#ffffff',
    muted: '#d4d4d8',
    accent: DEFAULT_ACCENT,
    onAccent: '#ffffff',
    font: DEFAULT_FONT,
  }
}

/** Derives a readable slide palette from the carousel's existing slides, falling back to dark defaults. */
export function extractSlidePalette(doc: CarouselDoc, preferred?: Slide): SlidePalette {
  const ordered = [
    ...(preferred ? [preferred] : []),
    ...[...doc.slides].reverse(),
    ...(doc.board?.pool ? [...doc.board.pool].reverse() : []),
  ]
  const background = ordered.find((s) => s.background)?.background ?? DEFAULT_FRAME_BACKGROUND
  const darkBg = relativeLuminance(background) < 0.35

  let font: TextLayer['font'] = DEFAULT_FONT
  let accent = DEFAULT_ACCENT
  let foundFont = false
  let foundAccent = false

  for (const slide of ordered) {
    for (const layer of slide.layers) {
      if (!foundFont && layer.type === 'text') {
        font = layer.font
        foundFont = true
      }
      if (!foundAccent) {
        const candidate = layer.type === 'shape' ? layer.fill : layer.type === 'text' ? layer.background : null
        if (candidate && isChromatic(candidate)) {
          accent = candidate
          foundAccent = true
        }
      }
      if (foundFont && foundAccent) break
    }
    if (foundFont && foundAccent) break
  }

  return {
    background,
    text: darkBg ? '#ffffff' : '#18181b',
    muted: darkBg ? '#d4d4d8' : '#52525b',
    accent,
    onAccent: relativeLuminance(accent) < 0.45 ? '#ffffff' : '#18181b',
    font,
  }
}

function blocksForLayout(id: SlideLayoutId, palette: SlidePalette): LayoutBlock[] {
  const base = { font: palette.font, color: palette.text, outline: null as null, background: null as null }
  switch (id) {
    case 'blank':
      return []
    case 'hook':
      return [
        {
          lines: 2,
          patch: { ...base, text: 'Your hook\ngoes here', size: 0.095, weight: 800, align: 'center', lineHeight: 1.08 },
        },
        {
          lines: 1,
          gapBefore: 0.045,
          patch: { ...base, text: 'Swipe to see why →', size: 0.042, weight: 700, align: 'center', color: palette.muted, lineHeight: 1.25 },
        },
      ]
    case 'title-body':
      return [
        {
          lines: 2,
          patch: { ...base, text: 'Slide headline', size: 0.074, weight: 800, align: 'left', lineHeight: 1.15 },
        },
        {
          lines: 3,
          gapBefore: 0.045,
          patch: {
            ...base,
            text: 'Add a short paragraph that explains one clear idea for this slide.',
            size: 0.042,
            weight: 400,
            align: 'left',
            color: palette.muted,
            lineHeight: 1.4,
          },
        },
      ]
    case 'list':
      return [
        {
          lines: 1,
          patch: { ...base, text: '3 things to know', size: 0.072, weight: 800, align: 'left', lineHeight: 1.15 },
        },
        {
          lines: 3,
          gapBefore: 0.05,
          patch: {
            ...base,
            text: '1. First point\n2. Second point\n3. Third point',
            size: 0.046,
            weight: 700,
            align: 'left',
            lineHeight: 1.55,
          },
        },
      ]
    case 'quote':
      return [
        {
          lines: 1,
          patch: {
            ...base,
            text: '“',
            font: 'Playfair Display',
            size: 0.16,
            weight: 700,
            align: 'center',
            color: palette.accent,
            lineHeight: 0.75,
          },
        },
        {
          lines: 2,
          gapBefore: 0.015,
          patch: {
            ...base,
            text: 'Words worth repeating\ngo right here.',
            font: 'Playfair Display',
            size: 0.062,
            weight: 700,
            align: 'center',
            lineHeight: 1.25,
          },
        },
        {
          lines: 1,
          gapBefore: 0.045,
          patch: { ...base, text: '— Name or source', size: 0.038, weight: 400, align: 'center', color: palette.muted, lineHeight: 1.25 },
        },
      ]
    case 'cta':
      return [
        {
          lines: 2,
          patch: { ...base, text: 'Save this\nfor later', size: 0.084, weight: 800, align: 'center', lineHeight: 1.1 },
        },
        {
          lines: 1,
          gapBefore: 0.04,
          patch: { ...base, text: 'Follow for more tips like this', size: 0.038, weight: 400, align: 'center', color: palette.muted, lineHeight: 1.3 },
        },
        {
          lines: 1,
          gapBefore: 0.055,
          patch: {
            ...base,
            text: 'Follow @handle',
            size: 0.044,
            weight: 800,
            align: 'center',
            color: palette.onAccent,
            background: palette.accent,
            lineHeight: 1.25,
          },
        },
      ]
  }
}

/** Materializes a per-slide layout into a standard Slide with editable native layers sized for `aspect`. */
export function buildLayoutSlide(
  id: SlideLayoutId,
  aspect: Aspect,
  palette: SlidePalette = defaultSlidePalette(),
  options?: { preview?: boolean },
): Slide {
  const blocks = blocksForLayout(id, palette)
  const ratio = ASPECT_RATIO[aspect]
  const band = SAFE_BANDS[aspect]
  const bandTopW = band.top / ratio
  const bandBottomW = band.bottom / ratio

  const heightsW = blocks.map((b) => b.lines * (b.patch.size ?? 0.064) * (b.patch.lineHeight ?? DEFAULT_TEXT_LINE_HEIGHT))
  const totalH = blocks.reduce((sum, b, i) => sum + heightsW[i] + (b.gapBefore ?? 0), 0)

  let cursorW = bandTopW + Math.max(0, (bandBottomW - bandTopW - totalH) / 2)
  const layers: TextLayer[] = blocks.map((b, i) => {
    cursorW += b.gapBefore ?? 0
    const y = round(cursorW * ratio)
    cursorW += heightsW[i]
    return defaultTextLayer({
      ...b.patch,
      y,
      ...(options?.preview ? { id: `ly_preview_${id}_${i}` } : {}),
    })
  })

  const slide: Slide = {
    id: options?.preview ? `sl_preview_${id}` : newId('sl'),
    layers,
  }
  if (palette.background !== DEFAULT_FRAME_BACKGROUND) slide.background = palette.background
  return slide
}

/** Builds the op batch that adds a materialized layout slide to either the board pool or the end of Final Carousel. */
export function addLayoutOps(
  doc: CarouselDoc,
  target: SlideLayoutTarget,
  layout: SlideLayoutId,
  anchorSlideId?: string | null,
): { slide: Slide; ops: Op[] } {
  const anchorSlide = anchorSlideId ? findContainer(doc, anchorSlideId) : undefined
  const palette = extractSlidePalette(doc, anchorSlide)
  const slide = buildLayoutSlide(layout, doc.aspect, palette)
  const anchor = anchorSlideId ? (framePos(doc, anchorSlideId) ?? { x: 0, y: 0 }) : { x: 0, y: 0 }
  const position = availableFramePos(doc, { x: anchor.x, y: anchor.y + 1.28 })

  if (target === 'board') {
    return { slide, ops: [{ op: 'pool.add', slide, ...position }] }
  }

  const slots = finalSlots(doc)
  const addOp: Op = { op: 'slide.add', after: doc.slides.at(-1)?.id ?? null, slide, frame: position }
  const initialOps = frameSequenceOps(doc, addOp)

  // If Final Carousel ends with empty slots, move the new slide after them so "+ Add slide" appends at the end.
  if (slots.length > 0 && slots.at(-1) === null) {
    const mid = applyAll(doc, initialOps)
    if (!('error' in mid)) {
      const moveOps = frameSequenceOps(mid.doc, { op: 'slide.move', slideId: slide.id, toIndex: slots.length })
      return { slide, ops: [...initialOps, ...moveOps] }
    }
  }

  return { slide, ops: initialOps }
}
