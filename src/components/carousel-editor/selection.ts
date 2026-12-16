// Selection state and pure helpers for the carousel editor.

/** What the canvas and the inspector act on within the current slide: the slide itself, one layer (maybe being typed in), or several layers. */
export type Selection =
  | { kind: 'none' }
  | { kind: 'layer'; id: string; editing: boolean }
  | { kind: 'layers'; ids: readonly string[] }

export const NONE: Selection = { kind: 'none' }
export const layerSelection = (id: string): Selection => ({ kind: 'layer', id, editing: false })

export const selectedIds = (selection: Selection): readonly string[] =>
  selection.kind === 'layer' ? [selection.id] : selection.kind === 'layers' ? selection.ids : []

export const isLayerSelected = (selection: Selection, id: string): boolean =>
  selection.kind === 'layer' ? selection.id === id : selection.kind === 'layers' ? selection.ids.includes(id) : false

/** Normalizes any list of layer ids: 0 → NONE, 1 → single layer, 2+ → multi-selection (deduplicated, preserving order). */
export function layersSelection(ids: readonly string[]): Selection {
  const unique: string[] = []
  for (const id of ids) {
    if (!unique.includes(id)) unique.push(id)
  }
  if (unique.length === 0) return NONE
  if (unique.length === 1) return layerSelection(unique[0])
  return { kind: 'layers', ids: unique }
}

/** Shift-click: adds a layer to the selection, or removes it if already selected. */
export function toggleLayerSelection(selection: Selection, id: string): Selection {
  const ids = selectedIds(selection)
  return layersSelection(ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id])
}

/** Stable identity for a selection, ignoring whether a single layer is being edited. */
export const selectionKey = (selection: Selection): string =>
  selection.kind === 'layer' ? selection.id : selection.kind === 'layers' ? selection.ids.join(',') : 'none'
