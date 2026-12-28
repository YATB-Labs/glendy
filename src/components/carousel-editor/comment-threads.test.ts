import { describe, expect, it } from 'vitest'
import { defaultBoard, type CarouselDoc, type Slide } from '#/lib/carousel-doc'
import { WHOLE_BOARD, type SlideComment } from '#/lib/slide-comments'
import { applyChanges, commentPlaces, type Change } from './comment-threads'

const at = new Date(0)
const user = { kind: 'user' as const, name: 'Dana' }
const message = (id: string, text = id) => ({ id, text, author: user, createdAt: at, attachments: [] })
const comment = (id: string, slideId = 's1', number = 1): SlideComment => ({
  id, slideId, number, x: 0.5, y: 0.5, layerId: null, resolvedAt: null, createdAt: at, messages: [message(id)],
})
const add = (c: SlideComment): Change => ({ kind: 'add', comment: c, retry: false })
const reply = (commentId: string, id: string): Change => ({ kind: 'reply', commentId, message: message(id), retry: false })

describe('applyChanges', () => {
  const saved = [comment('a'), comment('b', 's2'), comment('c', 's1', 2)]

  it('puts unsent changes on top of what the server has', () => {
    const now = applyChanges(saved, [add(comment('d', 's1', 0)), reply('d', 'r'), { kind: 'edit', messageId: 'r', text: 'new words' }, { kind: 'resolve', commentId: 'a', resolvedAt: at }])
    expect(now.map((c) => [c.id, c.number])).toEqual([['a', 1], ['b', 1], ['c', 2], ['d', 3]])
    expect(now[3].messages.map((m) => m.text)).toEqual(['d', 'new words'])
    expect(now[0].resolvedAt).toBe(at)
  })

  it('numbers the comments on the board apart from those on slides', () => {
    const board = (id: string): SlideComment => ({ ...comment(id), ...WHOLE_BOARD })
    expect(applyChanges([...saved, board('x')], [add(board('y'))]).map((c) => [c.id, c.number])).toEqual([['a', 1], ['b', 1], ['c', 2], ['x', 1], ['y', 2]])
  })

  it('shows a change once when the server already has it', () => {
    const landed = [{ ...comment('a'), messages: [message('a'), message('r')] }]
    expect(applyChanges(landed, [add(comment('a')), reply('a', 'r')])).toEqual(landed)
  })

  it('deletes a thread with its first message, and a reply alone', () => {
    const threads = [{ ...comment('a'), messages: [message('a'), message('r')] }, comment('c', 's1', 2)]
    expect(applyChanges(threads, [{ kind: 'delete', messageId: 'r' }])[0].messages.map((m) => m.id)).toEqual(['a'])
    expect(applyChanges(threads, [{ kind: 'delete', messageId: 'a' }]).map((c) => [c.id, c.number])).toEqual([['c', 1]])
  })

  it('drops a reply to a thread that is gone', () => {
    expect(applyChanges([], [reply('a', 'r')])).toEqual([])
  })
})

it('orders slides as the Final Carousel does, then the board', () => {
  const slide = (id: string): Slide => ({ id, layers: [] })
  const doc: CarouselDoc = {
    v: 1, title: '', aspect: '4:5', slides: [slide('s2'), slide('s1')],
    board: { ...defaultBoard(), pool: [slide('p')], slots: ['s2', null, 's1'] },
  }
  expect(commentPlaces(doc)).toEqual([{ id: null, number: null }, { id: 's2', number: 1 }, { id: 's1', number: 3 }, { id: 'p', number: null }])
})
