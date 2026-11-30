import { describe, expect, it } from 'vitest'
import { chatName, clampPostsWidth, parsePostsWidth } from './script-writer'

describe('posts panel width', () => {
  it('reads a saved width, and falls back to the default for a missing or broken cookie', () => {
    expect(parsePostsWidth('380')).toBe(380)
    expect(parsePostsWidth(undefined)).toBe(336)
    expect(parsePostsWidth('')).toBe(336)
    expect(parsePostsWidth('wide')).toBe(336)
  })

  it('keeps the width between 280 and 640, and inside the room the chat leaves', () => {
    expect(parsePostsWidth('90')).toBe(280)
    expect(parsePostsWidth('9000')).toBe(640)
    expect(clampPostsWidth(600, 500)).toBe(500)
    expect(clampPostsWidth(600, 100)).toBe(280)
  })
})

it('names an untitled chat by its number', () => {
  expect(chatName({ title: null, number: 3 })).toBe('Chat 3')
  expect(chatName({ title: 'Hooks', number: 3 })).toBe('Hooks')
})
