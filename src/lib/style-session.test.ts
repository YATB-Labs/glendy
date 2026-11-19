import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { StyleView } from '#/server/styles/styles'
import { SAVE_DELAY_MS, createStyleSession, type FileLike, type StyleTransport, type UploadResult } from './style-session'

type Call = { kind: string; [key: string]: unknown }

/** A server that records each call and lets a test settle uploads by hand. */
function fakeServer(images: string[] = []) {
  const calls: Call[] = []
  let order = [...images]
  const pending = new Map<string, (result: UploadResult) => void>()
  const transport: StyleTransport<FileLike> = {
    create: async (fields) => (calls.push({ kind: 'create', ...fields }), { ok: true }),
    save: async (fields) => (calls.push({ kind: 'save', ...fields }), { ok: true }),
    upload: ({ imageId, signal }, onProgress) => {
      calls.push({ kind: 'upload', imageId })
      onProgress(0.5)
      return new Promise((resolve) => {
        signal.addEventListener('abort', () => resolve({ ok: false, error: 'network' }))
        pending.set(imageId, (result) => {
          if (result.ok) order.push(imageId)
          resolve(result)
        })
      })
    },
    remove: async ({ imageId }) => {
      calls.push({ kind: 'remove', imageId })
      order = order.filter((i) => i !== imageId)
    },
    reorder: async ({ imageIds }) => {
      calls.push({ kind: 'reorder', imageIds })
      if (imageIds.length !== order.length || !imageIds.every((i) => order.includes(i))) return { ok: false, error: 'invalid_order' }
      order = [...imageIds]
      return { ok: true, images: order.map((id) => ({ id })) }
    },
    load: async () => ({ ok: true, style: view(order) }),
  }
  const finish = async (imageId: string, result: UploadResult = { ok: true, image: { width: 1080, height: 1350 } }) => {
    pending.get(imageId)?.(result)
    pending.delete(imageId)
    await vi.runAllTimersAsync()
  }
  return { calls, transport, finish, order: () => order, of: (kind: string) => calls.filter((c) => c.kind === kind) }
}

const view = (images: string[]): StyleView => ({
  id: 'style-1',
  title: 'Cozy',
  instructions: '',
  images: images.map((id, ordinal) => ({ id, ordinal, width: 1080, height: 1350 })),
  isEmpty: images.length === 0,
  createdAt: new Date(0),
  updatedAt: new Date(0),
})

const png = (name: string, size = 1000): FileLike => ({ name, type: 'image/png', size })

function session(server: ReturnType<typeof fakeServer>, initial: StyleView | null = null, onCreated = vi.fn()) {
  let n = 0
  const s = createStyleSession('style-1', initial, server.transport, {
    preview: (f) => `blob:${f.name}`,
    imageUrl: (styleId, imageId) => `/api/styles/${styleId}/images/${imageId}`,
    onCreated,
    newId: () => `img-${++n}`,
  })
  return Object.assign(s, { onCreated })
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('a new style', () => {
  it('creates nothing until the first change, then creates once and saves later typing after a pause', async () => {
    const server = fakeServer()
    const s = session(server)
    expect(s.getState().save).toBe('pristine')
    await vi.runAllTimersAsync()
    expect(server.calls).toEqual([])

    s.setTitle('C')
    s.setTitle('Co')
    await vi.runAllTimersAsync()
    expect(server.of('create')).toEqual([{ kind: 'create', id: 'style-1', title: 'C', instructions: '' }])
    expect(s.onCreated).toHaveBeenCalledOnce()
    expect(server.of('save')).toEqual([{ kind: 'save', styleId: 'style-1', title: 'Co' }])

    s.setInstructions('Short')
    s.setInstructions('Short sentences.')
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS - 1)
    expect(server.of('save')).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(server.of('save').at(-1)).toEqual({ kind: 'save', styleId: 'style-1', instructions: 'Short sentences.' })
    expect(s.getState()).toMatchObject({ created: true, save: 'saved' })
  })

  it('shows why it could not be created', async () => {
    const server = fakeServer()
    server.transport.create = async () => ({ ok: false, error: 'too_many_styles' })
    const s = session(server)
    s.setTitle('One more')
    await vi.runAllTimersAsync()
    expect(s.getState()).toMatchObject({ created: false, problem: 'too_many_styles' })
  })
})

describe('uploads', () => {
  it('creates the style for a first file, runs three at a time, and refuses what does not fit', async () => {
    const server = fakeServer()
    const s = session(server)
    s.addFiles([png('a.png'), { name: 'b.gif', type: 'image/gif', size: 10 }, png('c.png'), png('d.png'), png('e.png'), png('big.png', 11 * 1024 * 1024)])
    await vi.runAllTimersAsync()
    expect(server.of('create')).toHaveLength(1)
    expect(server.of('upload').map((c) => c.imageId)).toEqual(['img-1', 'img-2', 'img-3'])
    expect(s.getState().tiles.map((t) => `${t.id}:${t.status}`)).toEqual(['img-1:uploading', 'img-2:uploading', 'img-3:uploading', 'img-4:queued'])
    expect(s.getState().refused).toEqual({
      lines: ['b.gif: glendy reads JPEG, PNG and WebP. Export it as a JPEG and drop it again.', 'big.png is 11 MB. The limit is 10 MB a slide.'],
      overflow: 0,
    })
    expect(s.unsaved()).toBe(true)

    await server.finish('img-2')
    expect(server.of('upload').map((c) => c.imageId)).toContain('img-4')
    for (const id of ['img-1', 'img-3', 'img-4']) await server.finish(id)
    expect(s.getState().tiles.every((t) => t.status === 'ready')).toBe(true)
    // img-2 landed first, so the server had it first; the order shown wins.
    expect(server.order()).toEqual(['img-1', 'img-2', 'img-3', 'img-4'])
    expect(s.unsaved()).toBe(false)
  })

  it('stops at 20 and says how many did not fit', async () => {
    const server = fakeServer(Array.from({ length: 18 }, (_, i) => `old-${i}`))
    const s = session(server, view(server.order()))
    s.addFiles([png('1.png'), png('2.png'), png('3.png'), png('4.png')])
    expect(s.getState().tiles).toHaveLength(20)
    expect(s.getState().refused).toEqual({ lines: [], overflow: 2 })
  })

  it('marks a failed upload for Retry, and Retry sends the same image id', async () => {
    const server = fakeServer()
    const s = session(server, view([]))
    s.addFiles([png('a.png')])
    await vi.runAllTimersAsync()
    await server.finish('img-1', { ok: false, error: 'network' })
    expect(s.getState().tiles[0].status).toBe('failed')
    s.retry('img-1')
    await server.finish('img-1')
    expect(server.of('upload').map((c) => c.imageId)).toEqual(['img-1', 'img-1'])
    expect(s.getState().tiles[0]).toMatchObject({ status: 'ready', width: 1080 })
  })

  it('drops a file the server refuses and lists it', async () => {
    const server = fakeServer()
    const s = session(server, view([]))
    s.addFiles([png('fake.png')])
    await vi.runAllTimersAsync()
    await server.finish('img-1', { ok: false, error: 'unsupported_type' })
    expect(s.getState().tiles).toEqual([])
    expect(s.getState().refused?.lines).toEqual(['fake.png: glendy reads JPEG, PNG and WebP. Export it as a JPEG and drop it again.'])
  })
})

describe('order and removal', () => {
  it('sends the order shown after a move, and removes on the server', async () => {
    const server = fakeServer(['a', 'b', 'c'])
    const s = session(server, view(['a', 'b', 'c']))
    s.move(2, 0)
    s.commitOrder()
    await vi.runAllTimersAsync()
    expect(server.order()).toEqual(['c', 'a', 'b'])
    s.remove('a')
    await vi.runAllTimersAsync()
    expect(server.of('remove')).toEqual([{ kind: 'remove', imageId: 'a' }])
    expect(server.order()).toEqual(['c', 'b'])
    expect(server.of('reorder')).toHaveLength(1)
  })

  it('cancels an upload when its tile is removed', async () => {
    const server = fakeServer()
    const s = session(server, view([]))
    s.addFiles([png('a.png')])
    await vi.runAllTimersAsync()
    s.remove('img-1')
    await vi.runAllTimersAsync()
    expect(s.getState().tiles).toEqual([])
    expect(server.of('remove')).toEqual([{ kind: 'remove', imageId: 'img-1' }])
    expect(s.unsaved()).toBe(false)
  })

  it('reads the server order again when a reorder crosses an upload it had not heard of', async () => {
    const server = fakeServer(['a', 'b'])
    const s = session(server, view(['a', 'b']))
    server.order().push('elsewhere')
    s.move(1, 0)
    s.commitOrder()
    await vi.runAllTimersAsync()
    expect(server.of('reorder')).toEqual([{ kind: 'reorder', imageIds: ['b', 'a'] }])
    expect(server.order()).toEqual(['a', 'b', 'elsewhere'])
    expect(s.getState().save).toBe('saved')
  })
})

describe('an existing style', () => {
  it('shows "Untitled style" as an empty title, and saves only what changed', async () => {
    const server = fakeServer()
    const s = session(server, { ...view([]), title: 'Untitled style', instructions: 'Keep it short.' })
    expect(s.getState().title).toBe('')
    s.setTitle('Named')
    s.flush()
    await vi.runAllTimersAsync()
    expect(server.of('save')).toEqual([{ kind: 'save', styleId: 'style-1', title: 'Named' }])
    expect(server.of('create')).toEqual([])
  })

  it('says the style was deleted when a save finds it gone', async () => {
    const server = fakeServer()
    server.transport.save = async () => ({ ok: false, error: 'not_found' })
    const s = session(server, view([]))
    s.setInstructions('Hello')
    await vi.runAllTimersAsync()
    expect(s.getState().problem).toBe('deleted')
  })

  it('retries a save that could not reach the server', async () => {
    const server = fakeServer()
    let fails = 1
    const save = server.transport.save
    server.transport.save = (fields) => (fails-- > 0 ? Promise.reject(new Error('offline')) : save(fields))
    const s = session(server, view([]))
    s.setInstructions('Hello')
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS)
    expect(s.getState().save).toBe('retrying')
    await vi.runAllTimersAsync()
    expect(server.of('save')).toEqual([{ kind: 'save', styleId: 'style-1', instructions: 'Hello' }])
    expect(s.getState().save).toBe('saved')
  })
})
