import { describe, expect, it } from 'vitest'
import { clickCanvas, type TagSource } from './board-tags'

const at = (key: string) => ({ key, from: 'at' as TagSource })
const canvas = (key: string) => ({ key, from: 'canvas' as TagSource })
const keys = (tags: { key: string }[]) => tags.map((t) => t.key)

describe('clickCanvas', () => {
  it('a plain click tags just that item in place of the canvas tags, and keeps the @ tags', () => {
    expect(keys(clickCanvas([at('a'), canvas('b'), canvas('c')], canvas('d'), false))).toEqual(['a', 'd'])
  })

  it('a plain click on an item tagged with @ keeps that one tag and drops the canvas tags', () => {
    expect(clickCanvas([at('a'), canvas('b')], canvas('a'), false)).toEqual([at('a')])
  })

  it('a plain click on the only canvas tag keeps it tagged', () => {
    expect(keys(clickCanvas([canvas('b')], canvas('b'), false))).toEqual(['b'])
  })

  it('shift-click adds an item to every tag so far', () => {
    expect(keys(clickCanvas([at('a'), canvas('b')], canvas('c'), true))).toEqual(['a', 'b', 'c'])
  })

  it('shift-click removes a tagged item, whether it came from @ or the canvas', () => {
    expect(keys(clickCanvas([at('a'), canvas('b')], canvas('b'), true))).toEqual(['a'])
    expect(keys(clickCanvas([at('a'), canvas('b')], canvas('a'), true))).toEqual(['b'])
  })

  it('a click on empty canvas clears the canvas tags and keeps the @ tags', () => {
    expect(clickCanvas([at('a'), canvas('b'), canvas('c')], null, false)).toEqual([at('a')])
    expect(clickCanvas([canvas('b')], null, true)).toEqual([])
  })
})
