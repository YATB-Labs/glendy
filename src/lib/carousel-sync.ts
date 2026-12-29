// The editor's optimistic copy of a carousel document (docs/design/carousel-editor.md, "Optimistic UI"). A gesture
// runs the reducer locally and queues its batch; one job is in flight at a time. The shown document is always the
// server's latest document with the queued batches replayed on top, so a newer server document (someone else edited)
// and a rejected batch (dropped) both resolve by replaying. Undo and redo queue behind the edits, so they act on
// everything the creator did before them. Framework-free: the editor reads it through useSyncExternalStore.
import { applyAll, type CarouselDoc, type InvalidOpReason, type Op } from './carousel-doc'

type Edited = { ok: true; revision: number; doc: CarouselDoc }
type Failed<E extends string> = { ok: false; error: E }
type Stale = { ok: false; error: 'stale_revision'; revision: number; doc: CarouselDoc }

export type Transport = {
  edit: (batch: {
    batchId: string
    baseRevision: number
    ownRevisions?: number[]
    ops: Op[]
  }) => Promise<Edited | Stale | Failed<'not_found' | 'not_draft' | 'conversion_id'> | (Failed<'invalid_op'> & { reason: InvalidOpReason })>
  undo: (input?: { baseRevision?: number }) => Promise<Edited | Stale | Failed<'not_found' | 'not_draft' | 'conversion_id' | 'nothing_to_undo' | 'conflict'>>
  redo: (input?: { baseRevision?: number }) => Promise<Edited | Stale | Failed<'not_found' | 'not_draft' | 'conversion_id' | 'nothing_to_redo' | 'conflict'>>
}

/** Why the last job didn't land, for the editor to map to copy. `unreachable`: an undo or redo that hit a network error. */
export type SyncProblem =
  | InvalidOpReason
  | 'not_found'
  | 'conversion_id'
  | 'not_draft'
  | 'nothing_to_undo'
  | 'nothing_to_redo'
  | 'conflict'
  | 'stale_revision'
  | 'unreachable'

export type SyncConflict = {
  id: number
  kind: 'ops' | 'undo' | 'redo'
  /** Present for `ops` conflicts so the creator can explicitly re-apply their edit on top of the latest revision. */
  ops?: Op[]
}

export type SyncState = {
  doc: CarouselDoc
  revision: number
  /** `retrying` once the oldest unsent job has waited 10 s. */
  save: 'saved' | 'saving' | 'retrying'
  /** An undo or redo is waiting for the server. */
  busy: boolean
  /** `id` changes each time, so the same problem twice shows twice. */
  problem: { code: SyncProblem; id: number } | null
  /** The most recent stale-revision rejection, if still unresolved. */
  conflict: SyncConflict | null
}

type Job =
  | { kind: 'ops'; batchId: string; baseRevision: number; ops: Op[] }
  | { kind: 'undo' | 'redo'; baseRevision: number; done: (ok: boolean) => void }

export const STALLED_MS = 10_000
const MAX_OWN_BATCHES = 100
const retryDelay = (failures: number) => Math.min(5000, 500 * 2 ** failures)

export function createCarouselSync(initial: { doc: CarouselDoc; revision: number }, transport: Transport, newBatchId = () => crypto.randomUUID()) {
  let server = initial
  let jobs: Job[] = []
  let stalled = false
  let problem: SyncState['problem'] = null
  let conflict: SyncConflict | null = null
  let problems = 0
  let running = false
  const ownRevisions = new Set<number>()
  const ownBatches = new Set<string>()
  const listeners = new Set<() => void>()

  const rememberBatch = (batchId: string) => {
    ownBatches.add(batchId)
    if (ownBatches.size > MAX_OWN_BATCHES) {
      const oldest = ownBatches.values().next().value
      if (oldest !== undefined) ownBatches.delete(oldest)
    }
  }

  const pruneOwnRevisions = () => {
    const minBase = jobs.reduce((min, j) => Math.min(min, j.baseRevision), server.revision)
    for (const rev of ownRevisions) {
      if (rev <= minBase) ownRevisions.delete(rev)
    }
  }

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
    conflict,
  })
  let state = snapshot()
  const emit = () => {
    state = snapshot()
    for (const listener of listeners) listener()
  }
  const fail = (code: SyncProblem) => {
    const id = ++problems
    problem = { code, id }
    return id
  }
  const advanceQueuedBase = (from: number, to: number) => {
    if (to !== from + 1) return
    for (let i = 1; i < jobs.length; i++) {
      if (jobs[i].baseRevision === from) jobs[i] = { ...jobs[i], baseRevision: to }
    }
  }

  // A document resynced while a job was in flight can be newer than that job's answer, which it already contains.
  const take = (next: { revision: number; doc: CarouselDoc }) => {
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
          const own = [...ownRevisions].filter((r) => r > job.baseRevision).slice(-50)
          const result = await transport.edit({
            batchId: job.batchId,
            baseRevision: job.baseRevision,
            ...(own.length ? { ownRevisions: own } : {}),
            ops: job.ops,
          })
          if (result.ok) {
            ownRevisions.add(result.revision)
            take(result)
            advanceQueuedBase(job.baseRevision, result.revision)
          } else if (result.error === 'stale_revision') {
            take(result)
            const id = fail('stale_revision')
            conflict = { id, kind: 'ops', ops: job.ops }
          } else {
            fail(result.error === 'invalid_op' ? result.reason : result.error)
          }
        } else {
          const result = await transport[job.kind]({ baseRevision: job.baseRevision })
          if (result.ok) {
            ownRevisions.add(result.revision)
            take(result)
            advanceQueuedBase(job.baseRevision, result.revision)
          } else if (result.error === 'stale_revision') {
            take(result)
            const id = fail('stale_revision')
            conflict = { id, kind: job.kind }
          } else {
            fail(result.error)
          }
          job.done(result.ok)
        }
      } catch {
        // Offline or a 5xx. An edit retries under the same batch id, so it lands once. An undo or redo could have
        // landed, and repeating it would change something else, so it stops and says so.
        if (job.kind === 'ops') {
          await new Promise((resolve) => setTimeout(resolve, retryDelay(failures++)))
          continue
        }
        fail('unreachable')
        job.done(false)
      }
      clearTimeout(timer)
      failures = 0
      stalled = false
      jobs = jobs.slice(1)
      pruneOwnRevisions()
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
    dispatch(ops: Op[], options?: { baseRevision?: number }) {
      const applied = applyAll(state.doc, ops)
      if ('error' in applied) {
        fail(applied.error)
        emit()
        return false
      }
      const batchId = newBatchId()
      rememberBatch(batchId)
      const baseRevision = options?.baseRevision ?? server.revision
      conflict = null
      enqueue({ kind: 'ops', batchId, baseRevision, ops })
      return true
    },
    undo: (options?: { baseRevision?: number }) =>
      new Promise<boolean>((done) => enqueue({ kind: 'undo', baseRevision: options?.baseRevision ?? server.revision, done })),
    redo: (options?: { baseRevision?: number }) =>
      new Promise<boolean>((done) => enqueue({ kind: 'redo', baseRevision: options?.baseRevision ?? server.revision, done })),
    /**
     * Takes a document the server changed on its own (MCP edit, Remove captions, another tab) and shows
     * it with any queued batches replayed on top. An older revision than the one held is ignored.
     */
    resync(latest: { doc: CarouselDoc; revision: number }) {
      if (latest.revision <= server.revision) return
      server = latest
      pruneOwnRevisions()
      emit()
    },
    /** True when `batchId` was dispatched by this editor tab, so its live echo can be ignored. */
    isOwnBatch: (batchId: string) => ownBatches.has(batchId),
    /** Clears the displayed stale-revision conflict after the creator dismisses or resolves it. */
    clearConflict() {
      if (!conflict) return
      conflict = null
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
