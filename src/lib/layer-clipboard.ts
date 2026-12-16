import { ASPECT_RATIO, BOARD_ID, newId, round, type Aspect, type Layer } from '#/lib/carousel-doc'

export const PASTE_OFFSET = 0.03

export type LayerClipboard = {
  layer: Layer
  sourceSlideId: string
  mode: 'copy' | 'cut'
  lastTargetId: string | null
  pasteCount: number
}

export function toClipboard(layer: Layer, sourceSlideId: string, mode: LayerClipboard['mode']): LayerClipboard {
  return { layer: structuredClone(layer), sourceSlideId, mode, lastTargetId: null, pasteCount: 0 }
}

export function centerLayer(layer: Layer, at: { x: number; y: number }, aspect: Aspect): Layer {
  const height = layer.type === 'text' ? layer.size : layer.h
  return { ...layer, x: round(at.x - layer.w / 2), y: round(at.y - (height * ASPECT_RATIO[aspect]) / 2) }
}

export function pasteLayerFromClipboard(
  clipboard: LayerClipboard,
  targetSlideId: string,
  options: { aspect: Aspect; boardCenter?: { x: number; y: number } },
): { layer: Layer; next: LayerClipboard } {
  const crossingBoard = (clipboard.sourceSlideId === BOARD_ID) !== (targetSlideId === BOARD_ID)
  const startsOffset = !crossingBoard && clipboard.mode === 'copy' && targetSlideId === clipboard.sourceSlideId
  const step = clipboard.lastTargetId === targetSlideId ? clipboard.pasteCount : startsOffset ? 1 : 0

  const center = targetSlideId === BOARD_ID ? (options.boardCenter ?? { x: 0.5, y: 0.5 }) : { x: 0.5, y: 0.5 }
  const base = crossingBoard ? centerLayer(clipboard.layer, center, options.aspect) : clipboard.layer
  const layer: Layer = {
    ...structuredClone(clipboard.layer),
    id: newId('ly'),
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
