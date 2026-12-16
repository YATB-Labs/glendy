import { ASPECT_RATIO, BOARD_ID, newId, round, type Aspect, type Layer } from '#/lib/carousel-doc'

export const PASTE_OFFSET = 0.03

export type LayerClipboard = {
  layer: Layer
  sourceSlideId: string
  mode: 'copy' | 'cut'
  lastTargetId: string | null
  pasteCount: number
}

export function copyLayerToClipboard(layer: Layer, sourceSlideId: string): LayerClipboard {
  return {
    layer: structuredClone(layer),
    sourceSlideId,
    mode: 'copy',
    lastTargetId: null,
    pasteCount: 0,
  }
}

export function cutLayerToClipboard(layer: Layer, sourceSlideId: string): LayerClipboard {
  return {
    layer: structuredClone(layer),
    sourceSlideId,
    mode: 'cut',
    lastTargetId: null,
    pasteCount: 0,
  }
}

function centerAt(layer: Layer, at: { x: number; y: number }, aspect: Aspect): { x: number; y: number } {
  const height = layer.type === 'text' ? layer.size : layer.h
  return {
    x: at.x - layer.w / 2,
    y: at.y - (height * ASPECT_RATIO[aspect]) / 2,
  }
}

export function pasteLayerFromClipboard(
  clipboard: LayerClipboard,
  targetSlideId: string,
  options: {
    aspect: Aspect
    boardCenter?: { x: number; y: number }
    createId?: () => string
  },
): { layer: Layer; next: LayerClipboard } {
  const crossingBoard = (clipboard.sourceSlideId === BOARD_ID) !== (targetSlideId === BOARD_ID)
  const startsOffset = !crossingBoard && clipboard.mode === 'copy' && targetSlideId === clipboard.sourceSlideId
  const step = clipboard.lastTargetId === targetSlideId ? clipboard.pasteCount : startsOffset ? 1 : 0

  const base = crossingBoard
    ? centerAt(
        clipboard.layer,
        targetSlideId === BOARD_ID ? (options.boardCenter ?? { x: 0.5, y: 0.5 }) : { x: 0.5, y: 0.5 },
        options.aspect,
      )
    : { x: clipboard.layer.x, y: clipboard.layer.y }

  const clone = structuredClone(clipboard.layer)
  const layer: Layer = {
    ...clone,
    id: (options.createId ?? (() => newId('ly')))(),
    x: round(base.x + step * PASTE_OFFSET),
    y: round(base.y + step * PASTE_OFFSET),
  }

  const next: LayerClipboard = {
    ...clipboard,
    mode: targetSlideId === clipboard.sourceSlideId ? 'copy' : clipboard.mode,
    lastTargetId: targetSlideId,
    pasteCount: step + 1,
  }

  return { layer, next }
}
