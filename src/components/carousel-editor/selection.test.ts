import { describe, expect, it } from 'vitest'
import { NONE, isLayerSelected, layerSelection, layersSelection, selectedIds, selectionKey, toggleLayerSelection } from './selection'

describe('carousel editor selection helpers', () => {
  it('normalizes 0, 1, and 2+ ids and deduplicates in order', () => {
    expect(layersSelection([])).toEqual(NONE)
    expect(layersSelection(['a'])).toEqual({ kind: 'layer', id: 'a', editing: false })
    expect(layersSelection(['a', 'a'])).toEqual({ kind: 'layer', id: 'a', editing: false })
    expect(layersSelection(['a', 'b', 'a', 'c'])).toEqual({ kind: 'layers', ids: ['a', 'b', 'c'] })
  })

  it('toggles membership cleanly across none, single, and multi-select', () => {
    const s1 = toggleLayerSelection(NONE, 'a')
    expect(s1).toEqual(layerSelection('a'))
    const s2 = toggleLayerSelection(s1, 'b')
    expect(s2).toEqual({ kind: 'layers', ids: ['a', 'b'] })
    const s3 = toggleLayerSelection(s2, 'c')
    expect(s3).toEqual({ kind: 'layers', ids: ['a', 'b', 'c'] })
    expect(toggleLayerSelection(s3, 'b')).toEqual({ kind: 'layers', ids: ['a', 'c'] })
    expect(toggleLayerSelection(s2, 'a')).toEqual(layerSelection('b'))
    expect(toggleLayerSelection(s1, 'a')).toEqual(NONE)
  })

  it('never leaves editing mode active when growing a single layer into a multi-selection', () => {
    const editing = { kind: 'layer' as const, id: 'a', editing: true }
    const multi = toggleLayerSelection(editing, 'b')
    expect(multi).toEqual({ kind: 'layers', ids: ['a', 'b'] })
    expect('editing' in multi).toBe(false)
  })

  it('reports selectedIds, membership, and stable keys', () => {
    expect(selectedIds(NONE)).toEqual([])
    expect(selectedIds(layerSelection('a'))).toEqual(['a'])
    const multi = layersSelection(['a', 'b'])
    expect(selectedIds(multi)).toEqual(['a', 'b'])
    expect(isLayerSelected(multi, 'a')).toBe(true)
    expect(isLayerSelected(multi, 'b')).toBe(true)
    expect(isLayerSelected(multi, 'c')).toBe(false)
    expect(selectionKey(NONE)).toBe('none')
    expect(selectionKey(layerSelection('a'))).toBe('a')
    expect(selectionKey({ kind: 'layer', id: 'a', editing: true })).toBe('a')
    expect(selectionKey(multi)).toBe('a,b')
  })
})
