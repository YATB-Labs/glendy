import { afterEach, describe, expect, it, vi } from 'vitest'
import { applyAll, CarouselDoc, defaultTextLayer, photoLayer, type Op } from './carousel-doc'
import { createCarouselSync, type Transport } from './carousel-sync'

const doc: CarouselDoc = CarouselDoc.parse({
  v: 1,
  title: 'Week in the Bay',
  aspect: '4:5',
  slides: [
    { id: 'sl_slide0001', layers: [defaultTextLayer({ id: 'ly_text0001' })] },
    { id: 'sl_slide0002', layers: [{ ...photoLayer({ photoId: 'ph_photo0002', mediaAspect: 4 / 5 }, '4:5'), id: 'ly_photo002' }] },
  ],
})
const photoOf = (d: CarouselDoc) => {
  const layer = d.slides[1].layers[0]
  return layer.type === 'photo' ? layer.photoId : null
}
const title = (t: string): Op => ({ op: 'doc.setTitle', title: t })
const color = (c: string): Op => ({ op: 'layer.update', slideId: 'sl_slide0001', layerId: 'ly_text0001', patch: { color: c } })

/** A server that applies batches like applyCarouselOps, and lets a test hold, fail or reject the next call. */
function fakeServer() {
  let current = { doc, revision: 1 }
  const sent: { batchId: string; ops: Op[] }[] = []
  const gates: (() => Promise<void>)[] = []
  const apply = (ops: Op[]) => {
    const applied = applyAll(current.doc, ops)
    if ('error' in applied) return { ok: false as const, error: 'invalid_op' as const, reason: applied.error }
    current = { doc: applied.doc, revision: current.revision + 1 }
    return { ok: true as const, ...current }
  }
  const transport: Transport = {
    async edit(batch) {
      sent.push(batch)
      await gates.shift()?.()
      return apply(batch.ops)
    },
    undo: async () => ({ ok: false, error: 'nothing_to_undo' }),
    redo: async () => ({ ok: false, error: 'nothing_to_redo' }),
  }
  return { transport, sent, gates, edit: (ops: Op[]) => apply(ops) }
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 0))

afterEach(() => vi.useRealTimers())

describe('createCarouselSync', () => {
  it('shows an edit at once, sends one batch at a time, and reads Saved when the server has them', async () => {
    const server = fakeServer()
    let release!: () => void
    server.gates.push(() => new Promise((r) => (release = r)))
    const sync = createCarouselSync({ doc, revision: 1 }, server.transport)
    sync.dispatch([title('One')])
    sync.dispatch([title('Two')])
    expect(sync.getState()).toMatchObject({ save: 'saving', doc: { title: 'Two' } })
    await settled()
    expect(server.sent.map((b) => b.ops)).toEqual([[title('One')]])
    release()
    await settled()
    await settled()
    expect(server.sent).toHaveLength(2)
    expect(sync.getState()).toMatchObject({ save: 'saved', revision: 3, doc: { title: 'Two' } })
  })

  it('replays queued batches on a newer server document', async () => {
    const server = fakeServer()
    let release!: () => void
    server.gates.push(() => new Promise((r) => (release = r)))
    const sync = createCarouselSync({ doc, revision: 1 }, server.transport)
    sync.dispatch([title('Mine')])
    sync.dispatch([color('#000000')])
    await settled()
    server.edit([{ op: 'doc.setAspect', aspect: '9:16' }]) // someone else, before the first batch lands
    release()
    await settled()
    expect(sync.getState().doc).toMatchObject({ aspect: '9:16', title: 'Mine' })
    expect(sync.getState().doc.slides[0].layers[0]).toMatchObject({ color: '#000000' })
  })

  it('drops a rejected batch, says why, and keeps the rest', async () => {
    const server = fakeServer()
    let release!: () => void
    server.gates.push(() => new Promise((r) => (release = r)))
    const sync = createCarouselSync({ doc, revision: 1 }, server.transport)
    sync.dispatch([color('#000000')])
    sync.dispatch([title('Kept')])
    await settled()
    server.edit([{ op: 'layer.remove', slideId: 'sl_slide0001', layerId: 'ly_text0001' }])
    release()
    await settled()
    await settled()
    expect(sync.getState()).toMatchObject({ save: 'saved', problem: { code: 'layer_not_found' }, doc: { title: 'Kept' } })
    expect(sync.getState().doc.slides[0].layers).toEqual([])
  })

  it('retries a failed send with the same batch id and reads Not saved after 10 s', async () => {
    vi.useFakeTimers()
    const server = fakeServer()
    for (let i = 0; i < 6; i++) server.gates.push(() => Promise.reject(new Error('offline')))
    const sync = createCarouselSync({ doc, revision: 1 }, server.transport)
    sync.dispatch([title('Offline')])
    await vi.advanceTimersByTimeAsync(9000)
    expect(sync.getState().save).toBe('saving')
    await vi.advanceTimersByTimeAsync(2000)
    expect(sync.getState().save).toBe('retrying')
    await vi.advanceTimersByTimeAsync(30_000)
    expect(new Set(server.sent.map((b) => b.batchId)).size).toBe(1)
    expect(server.sent.length).toBe(7)
    expect(sync.getState()).toMatchObject({ save: 'saved', doc: { title: 'Offline' } })
  })

  it('refuses an edit that does not apply, without sending it', () => {
    const server = fakeServer()
    const sync = createCarouselSync({ doc, revision: 1 }, server.transport)
    expect(sync.dispatch([{ op: 'slide.remove', slideId: 'sl_nothere01' }])).toBe(false)
    expect(sync.getState()).toMatchObject({ save: 'saved', problem: { code: 'slide_not_found' } })
    expect(server.sent).toEqual([])
  })

  it('takes a document the server changed on its own, with queued edits on top, and never goes back to an older one', async () => {
    const server = fakeServer()
    let release!: () => void
    const held = new Promise<void>((r) => (release = r))
    // The first batch lands on the server at once, but its answer is held until the test releases it.
    const transport: Transport = { ...server.transport, edit: async (batch) => ((result) => held.then(() => result))(server.edit(batch.ops)) }
    const sync = createCarouselSync({ doc, revision: 1 }, transport)
    sync.dispatch([title('Mine')])
    sync.dispatch([color('#000000')])
    await settled()
    // Remove captions applies its photo after that batch landed, and the editor reads the carousel again.
    const captioned = server.edit([{ op: 'layer.update', slideId: 'sl_slide0002', layerId: 'ly_photo002', patch: { photoId: 'ph_nocaption' } }])
    if (!captioned.ok) throw new Error('setup')
    sync.resync(captioned)
    expect(sync.getState()).toMatchObject({ revision: 3, save: 'saving', doc: { title: 'Mine' } })
    expect(photoOf(sync.getState().doc)).toBe('ph_nocaption')
    expect(sync.getState().doc.slides[0].layers[0]).toMatchObject({ color: '#000000' })
    sync.resync({ doc, revision: 1 })
    expect(sync.getState().revision).toBe(3)

    const shown: string[] = []
    sync.subscribe(() => shown.push(photoOf(sync.getState().doc) ?? ''))
    release() // the held answer is revision 2, older than what the editor now holds
    await settled()
    await settled()
    expect(sync.getState()).toMatchObject({ save: 'saved', revision: 4, doc: { title: 'Mine' } })
    expect(shown).toEqual(['ph_nocaption', 'ph_nocaption'])
    expect(sync.getState().doc.slides[0].layers[0]).toMatchObject({ color: '#000000' })
  })

  it('runs undo behind the edits queued before it', async () => {
    const server = fakeServer()
    const sync = createCarouselSync({ doc, revision: 1 }, server.transport)
    sync.dispatch([title('First')])
    const undone = sync.undo()
    expect(sync.getState().busy).toBe(true)
    expect(await undone).toBe(false)
    expect(sync.getState()).toMatchObject({ busy: false, revision: 2, doc: { title: 'First' }, problem: { code: 'nothing_to_undo' } })
  })

  it('preserves per-job baseRevision across resync, tracks own batches, and handles stale_revision with Apply mine', async () => {
    const sent: { batchId: string; baseRevision: number; ops: Op[] }[] = []
    let nextResult: Awaited<ReturnType<Transport['edit']>> = {
      ok: false,
      error: 'stale_revision',
      revision: 3,
      doc: { ...doc, title: 'MCP title' },
    }
    const transport: Transport = {
      async edit(batch) {
        sent.push(batch)
        return nextResult
      },
      undo: async () => ({ ok: false, error: 'nothing_to_undo' }),
      redo: async () => ({ ok: false, error: 'nothing_to_redo' }),
    }
    const batchId = '00000000-0000-4000-8000-000000000001' as const
    const sync = createCarouselSync({ doc, revision: 1 }, transport, () => batchId)
    // Resync to rev 2 before dispatch, then dispatch explicitly based on rev 1 (e.g. captured on input focus).
    sync.resync({ doc: { ...doc, title: 'Midway' }, revision: 2 })
    sync.dispatch([title('My stale title')], { baseRevision: 1 })
    expect(sync.isOwnBatch(batchId)).toBe(true)
    expect(sync.isOwnBatch('remote-batch')).toBe(false)
    await settled()
    expect(sent[0]).toMatchObject({ batchId, baseRevision: 1 })
    expect(sync.getState()).toMatchObject({
      revision: 3,
      doc: { title: 'MCP title' },
      problem: { code: 'stale_revision' },
      conflict: { kind: 'ops', ops: [title('My stale title')] },
    })

    // Creator clicks "Apply mine": re-dispatches against the new revision 3.
    const ops = sync.getState().conflict!.ops!
    nextResult = { ok: true, revision: 4, doc: { ...doc, title: 'My stale title' } }
    sync.dispatch(ops)
    await settled()
    expect(sent[1]).toMatchObject({ baseRevision: 3 })
    expect(sync.getState()).toMatchObject({ revision: 4, doc: { title: 'My stale title' }, conflict: null })
  })

  it('sends baseRevision on undo and resyncs on stale_revision', async () => {
    const seen: (number | undefined)[] = []
    const transport: Transport = {
      edit: async () => ({ ok: false, error: 'not_found' }),
      undo: async (input) => {
        seen.push(input?.baseRevision)
        return { ok: false, error: 'stale_revision', revision: 4, doc: { ...doc, title: 'From MCP' } }
      },
      redo: async () => ({ ok: false, error: 'nothing_to_redo' }),
    }
    const sync = createCarouselSync({ doc, revision: 2 }, transport)
    expect(await sync.undo()).toBe(false)
    expect(seen).toEqual([2])
    expect(sync.getState()).toMatchObject({
      revision: 4,
      doc: { title: 'From MCP' },
      problem: { code: 'stale_revision' },
      conflict: { kind: 'undo' },
    })
  })
})
