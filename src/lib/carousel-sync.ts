// The editor's optimistic copy of a carousel document (docs/design/carousel-editor.md, "Optimistic UI"). A gesture
// runs the reducer locally and queues its batch; one job is in flight at a time. The shown document is always the
// server's latest document with the queued batches replayed on top, so a newer server document (someone else edited)
// and a rejected batch (dropped) both resolve by replaying. Undo, redo and Use this moment queue behind the edits, so
// they act on everything the creator did before them. Framework-free: the editor reads it through useSyncExternalStore.
import { applyAll, type CarouselDoc, type InvalidOpReason, type Op } from './carousel-doc'

type Edited = { ok: true; revision: number; doc: CarouselDoc }
type Failed<E extends string> = { ok: false; error: E }

export type Transport = {
  edit: (batch: { batchId: string; baseRevision: number; ops: Op[] }) => Promise<Edited | Failed<'not_found' | 'not_draft'> | (Failed<'invalid_op'> & { reason: InvalidOpReason })>
  undo: () => Promise<Edited | Failed<'not_found' | 'not_draft' | 'nothing_to_undo' | 'conflict'>>
  redo: () => Promise<Edited | Failed<'not_found' | 'not_draft' | 'nothing_to_redo' | 'conflict'>>
  capture: (moment: { slideId: string; timeMs: number; layerId?: string }) => Promise<
    (Edited & { photoId: string; timeMs: number }) | Failed<'not_found' | 'not_draft' | 'out_of_range' | 'frame_failed'> | (Failed<'invalid_op'> & { reason: InvalidOpReason })
  >
}

/** Why the last job didn't land, for the editor to map to copy. `unreachable`: an undo, redo or capture that hit a network error. */
export type SyncProblem = InvalidOpReason | 'not_found' | 'not_draft' | 'nothing_to_undo' | 'nothing_to_redo' | 'conflict' | 'out_of_range' | 'frame_failed' | 'unreachable'

export type SyncState = {
  doc: CarouselDoc
  revision: number
  /** `retrying` once the oldest unsent job has waited 10 s. */
  save: 'saved' | 'saving' | 'retrying'
  /** An undo, redo or capture is waiting for the server. */
  busy: boolean
  /** `id` changes each time, so the same problem twice shows twice. */
  problem: { code: SyncProblem; id: number } | null
}

type Job =
  | { kind: 'ops'; batchId: string; ops: Op[] }
  | { kind: 'undo' | 'redo'; done: (ok: boolean) => void }
  | { kind: 'capture'; slideId: string; timeMs: number; layerId?: string; done: (photo: Captured | null) => void }

/** A frame Use this moment cut: the photo and the moment it shows, snapped to the start of a video frame. */
export type Captured = { photoId: string; timeMs: number }

export const STALLED_MS = 10_000
const retryDelay = (failures: number) => Math.min(5000, 500 * 2 ** failures)

export function createCarouselSync(initial: { doc: CarouselDoc; revision: number }, transport: Transport, newBatchId = () => crypto.randomUUID()) {
  let server = initial
  let jobs: Job[] = []
  let stalled = false
  let problem: SyncState['problem'] = null
  let problems = 0
  let running = false
  const listeners = new Set<() => void>()

  const shown = (doc: CarouselDoc, job: Job) => {
    if (job.kind !== 'ops') return doc
    const applied = applyAll(doc, job.ops)
    // A batch that no longer applies is shown without it; the server rejects it too, and it is dropped then.
    return 'error' in applied ? doc : applied.doc
  }
  const snapshot = (): SyncState => ({
    doc: jobs.reduce(shown, server.doc),
    revision: server.revision,
    save: jobs.length === 0 ? 'saved' : stalled ? 'retrying' : 'saving',
    busy: jobs.some((j) => j.kind !== 'ops'),
    problem,
  })
  let state = snapshot()
  const emit = () => {
    state = snapshot()
    for (const listener of listeners) listener()
  }
  const fail = (code: SyncProblem) => (problem = { code, id: ++problems })
  // A document resynced while a job was in flight can be newer than that job's answer, which it already contains.
  const take = (next: Edited) => {
    if (next.revision >= server.revision) server = next
  }

  async function pump() {
    if (running) return
    running = true
    let failures = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    let timed: Job | undefined
    while (jobs.length) {
      const job = jobs[0]
      // The clock runs from when the job reached the head of the queue, across its retries.
      if (timed !== job) {
        timed = job
        timer = setTimeout(() => {
          if (jobs[0] !== job) return
          stalled = true
          emit()
        }, STALLED_MS)
      }
      try {
        if (job.kind === 'ops') {
          const result = await transport.edit({ batchId: job.batchId, baseRevision: server.revision, ops: job.ops })
          if (result.ok) take(result)
          else fail(result.error === 'invalid_op' ? result.reason : result.error)
        } else if (job.kind === 'capture') {
          const result = await transport.capture({ slideId: job.slideId, timeMs: job.timeMs, layerId: job.layerId })
          if (result.ok) take(result)
          else fail(result.error === 'invalid_op' ? result.reason : result.error)
          job.done(result.ok ? { photoId: result.photoId, timeMs: result.timeMs } : null)
        } else {
          const result = await transport[job.kind]()
          if (result.ok) take(result)
          else fail(result.error)
          job.done(result.ok)
        }
      } catch {
        // Offline or a 5xx. An edit retries under the same batch id, so it lands once. An undo, redo or capture could
        // have landed, and repeating it would change something else, so it stops and says so.
        if (job.kind === 'ops') {
          await new Promise((resolve) => setTimeout(resolve, retryDelay(failures++)))
          continue
        }
        fail('unreachable')
        if (job.kind === 'capture') job.done(null)
        else job.done(false)
      }
      clearTimeout(timer)
      failures = 0
      stalled = false
      jobs = jobs.slice(1)
      emit()
    }
    running = false
  }

  const enqueue = (job: Job) => {
    jobs = [...jobs, job]
    emit()
    void pump()
  }

  return {
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    getState: () => state,
    /** Applies `ops` at once and queues them as one batch: one gesture, one undo step. False when they don't apply. */
    dispatch(ops: Op[]) {
      const applied = applyAll(state.doc, ops)
      if ('error' in applied) {
        fail(applied.error)
        emit()
        return false
      }
      enqueue({ kind: 'ops', batchId: newBatchId(), ops })
      return true
    },
    undo: () => new Promise<boolean>((done) => enqueue({ kind: 'undo', done })),
    redo: () => new Promise<boolean>((done) => enqueue({ kind: 'redo', done })),
    /** Cuts the frame at `timeMs` and sets it as the layer's picture (else the slide's photo) on the server. Resolves to the photo and its snapped moment, or null. */
    capture: (slideId: string, timeMs: number, layerId?: string) => new Promise<Captured | null>((done) => enqueue({ kind: 'capture', slideId, timeMs, layerId, done })),
    /**
     * Takes a document the server changed on its own, such as the layer.update that Remove captions applied, and shows
     * it with the queued batches replayed on top. An older revision than the one held is ignored.
     */
    resync(latest: { doc: CarouselDoc; revision: number }) {
      if (latest.revision <= server.revision) return
      server = latest
      emit()
    },
    /** Resolves once every queued job has been answered. */
    whenSaved: () =>
      new Promise<void>((resolve) => {
        const check = () => {
          if (jobs.length) return
          listeners.delete(check)
          resolve()
        }
        listeners.add(check)
        check()
      }),
    /** True while edits are unsent, so leaving the page would lose them. */
    unsaved: () => jobs.some((j) => j.kind === 'ops'),
  }
}

export type CarouselSync = ReturnType<typeof createCarouselSync>
