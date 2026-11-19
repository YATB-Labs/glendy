// The style editor's working copy (docs/design/styles.md, "Create" and "Reference slide upload"). Text autosaves
// after a pause; files upload three at a time; removals and the slide order sync through one queue, so the server
// always ends up in the order shown. Nothing is created until the first change. Framework-free: the editor reads it
// through useSyncExternalStore, and the store outlives the page, so /styles/new can hand an upload in flight to
// /styles/$styleId.
import type { StyleView } from '#/server/styles/styles'
import { MAX_IMAGES, UNTITLED, fileRefusalCopy, refusal, type StyleError } from './styles'

export type FileLike = { name: string; type: string; size: number }

type Fail<E extends string> = { ok: false; error: E }
export type UploadResult = { ok: true; image: { width: number; height: number } } | Fail<StyleError | 'network'>

export type StyleTransport<F extends FileLike> = {
  create: (fields: { id: string; title: string; instructions: string }) => Promise<{ ok: true } | Fail<'not_found' | 'too_many_styles' | 'too_long'>>
  save: (fields: { styleId: string; title?: string; instructions?: string }) => Promise<{ ok: true } | Fail<'not_found' | 'too_long'>>
  upload: (target: { styleId: string; imageId: string; file: F; signal: AbortSignal }, onProgress: (fraction: number) => void) => Promise<UploadResult>
  remove: (target: { styleId: string; imageId: string }) => Promise<unknown>
  reorder: (target: { styleId: string; imageIds: string[] }) => Promise<{ ok: true; images: { id: string }[] } | Fail<'not_found' | 'invalid_order'>>
  load: (styleId: string) => Promise<{ ok: true; style: StyleView } | Fail<'not_found'>>
}

export type Tile = {
  id: string
  status: 'queued' | 'uploading' | 'failed' | 'ready'
  progress: number
  src: string
  width: number | null
  height: number | null
}

export type StyleSessionState = {
  id: string
  /** False on /styles/new until the first change creates the style. */
  created: boolean
  title: string
  instructions: string
  tiles: Tile[]
  save: 'pristine' | 'saving' | 'saved' | 'retrying'
  problem: 'deleted' | 'too_many_styles' | 'too_long' | null
  /** The files the last add turned away, one alert line each, and how many didn't fit. */
  refused: { lines: string[]; overflow: number } | null
}

export const SAVE_DELAY_MS = 600
export const UPLOADS_AT_ONCE = 3
const RETRY_MS = 2000

type Options<F> = {
  preview: (file: F) => string
  imageUrl: (styleId: string, imageId: string) => string
  onCreated?: (styleId: string) => void
  newId?: () => string
}

export type StyleSession<F extends FileLike> = ReturnType<typeof createStyleSession<F>>

export function createStyleSession<F extends FileLike>(id: string, initial: StyleView | null, transport: StyleTransport<F>, options: Options<F>) {
  const newId = options.newId ?? (() => crypto.randomUUID())
  const shownTitle = (title: string) => (title === UNTITLED ? '' : title)
  let state: StyleSessionState = {
    id,
    created: initial !== null,
    title: initial ? shownTitle(initial.title) : '',
    instructions: initial?.instructions ?? '',
    tiles: (initial?.images ?? []).map((i) => ({ id: i.id, status: 'ready', progress: 1, src: options.imageUrl(id, i.id), width: i.width, height: i.height })),
    save: initial ? 'saved' : 'pristine',
    problem: null,
    refused: null,
  }
  /** The text the server has. */
  let saved = { title: state.title, instructions: state.instructions }
  /** The image ids the server has, in its order. */
  let serverOrder = state.tiles.map((t) => t.id)
  const files = new Map<string, F>()
  const uploads = new Map<string, AbortController>()
  const removals = new Set<string>()
  let creating: Promise<boolean> | null = initial ? Promise.resolve(true) : null
  let saveTimer: ReturnType<typeof setTimeout> | undefined
  let saving = false
  let syncing = false
  let syncAgain = false
  let disposed = false
  const listeners = new Set<() => void>()

  const set = (patch: Partial<StyleSessionState>) => {
    state = { ...state, ...patch }
    for (const listener of listeners) listener()
  }
  const setTile = (tileId: string, patch: Partial<Tile>) => set({ tiles: state.tiles.map((t) => (t.id === tileId ? { ...t, ...patch } : t)) })
  const textDirty = () => state.title !== saved.title || state.instructions !== saved.instructions
  const busy = () => textDirty() || saving || syncing || state.tiles.some((t) => t.status === 'queued' || t.status === 'uploading')
  const settle = () => {
    if (state.save !== 'pristine' && state.save !== 'retrying' && !state.problem) set({ save: busy() ? 'saving' : 'saved' })
  }

  function ensureCreated(): Promise<boolean> {
    creating ??= (async () => {
      const fields = { title: state.title, instructions: state.instructions }
      set({ save: 'saving' })
      const result = await transport.create({ id, ...fields }).catch(() => null)
      if (!result?.ok) {
        set({ save: 'pristine', problem: result?.error === 'too_many_styles' || result?.error === 'too_long' ? result.error : null })
        creating = null
        return false
      }
      saved = fields
      set({ created: true })
      options.onCreated?.(id)
      settle()
      return true
    })()
    return creating
  }

  async function saveText() {
    clearTimeout(saveTimer)
    if (saving || !state.created || !textDirty() || disposed) return
    saving = true
    const sent = { title: state.title, instructions: state.instructions }
    const result = await transport
      .save({
        styleId: id,
        ...(sent.title !== saved.title && { title: sent.title }),
        ...(sent.instructions !== saved.instructions && { instructions: sent.instructions }),
      })
      .catch(() => null)
    saving = false
    if (result?.ok) {
      saved = sent
      if (state.save === 'retrying') set({ save: 'saving' })
      if (textDirty()) void saveText()
    } else if (result?.error === 'not_found') {
      set({ problem: 'deleted' })
    } else if (result?.error === 'too_long') {
      set({ problem: 'too_long' })
    } else {
      set({ save: 'retrying' })
      saveTimer = setTimeout(() => void saveText(), RETRY_MS)
    }
    settle()
  }

  function edit(patch: { title: string } | { instructions: string }) {
    if (state.problem === 'deleted') return
    set({ ...patch, problem: null, save: state.save === 'pristine' ? 'pristine' : 'saving' })
    clearTimeout(saveTimer)
    if (!state.created) {
      void ensureCreated().then((ok) => {
        if (ok) void saveText()
      })
      return
    }
    saveTimer = setTimeout(() => void saveText(), SAVE_DELAY_MS)
  }

  function pump() {
    if (!state.created || disposed) return
    for (const tile of state.tiles) {
      if (uploads.size >= UPLOADS_AT_ONCE) return
      if (tile.status === 'queued') void upload(tile.id)
    }
  }

  async function upload(imageId: string) {
    const file = files.get(imageId)
    if (!file) return
    const controller = new AbortController()
    uploads.set(imageId, controller)
    setTile(imageId, { status: 'uploading', progress: 0 })
    const result = await transport
      .upload({ styleId: id, imageId, file, signal: controller.signal }, (progress) => uploads.get(imageId) === controller && setTile(imageId, { progress }))
      .catch((): UploadResult => ({ ok: false, error: 'network' }))
    if (uploads.get(imageId) !== controller) return
    uploads.delete(imageId)
    if (result.ok) {
      files.delete(imageId)
      serverOrder = [...serverOrder, imageId]
      setTile(imageId, { status: 'ready', progress: 1, ...result.image })
      void syncImages()
    } else if (result.error === 'network') {
      setTile(imageId, { status: 'failed' })
    } else if (result.error === 'not_found') {
      set({ problem: 'deleted' })
    } else {
      drop(imageId)
      const lines = [...(state.refused?.lines ?? []), fileRefusalCopy(file, result.error)]
      set({ refused: { lines, overflow: state.refused?.overflow ?? 0 } })
    }
    pump()
    settle()
  }

  function drop(imageId: string) {
    const tile = state.tiles.find((t) => t.id === imageId)
    if (tile && files.has(imageId)) URL.revokeObjectURL(tile.src)
    files.delete(imageId)
    set({ tiles: state.tiles.filter((t) => t.id !== imageId) })
  }

  /** Removals first, then the order: sends the order shown whenever the server has the same images in another order. */
  async function syncImages() {
    if (syncing) {
      syncAgain = true
      return
    }
    syncing = true
    settle()
    do {
      syncAgain = false
      for (const imageId of removals) {
        await transport.remove({ styleId: id, imageId }).catch(() => null)
        removals.delete(imageId)
        serverOrder = serverOrder.filter((i) => i !== imageId)
      }
      const shown = state.tiles.filter((t) => t.status === 'ready').map((t) => t.id)
      const same = shown.length === serverOrder.length && shown.every((i) => serverOrder.includes(i))
      if (!same || shown.every((i, n) => serverOrder[n] === i)) continue
      const result = await transport.reorder({ styleId: id, imageIds: shown }).catch(() => null)
      if (result?.ok) serverOrder = result.images.map((i) => i.id)
      else if (result?.error === 'not_found') set({ problem: 'deleted' })
      else {
        // An upload landed or a removal happened that this tab hadn't heard of yet: read the server's order and try again.
        const fresh = await transport.load(id).catch(() => null)
        if (fresh?.ok) {
          serverOrder = fresh.style.images.map((i) => i.id)
          syncAgain = true
        }
      }
    } while (syncAgain && !disposed && state.problem !== 'deleted')
    syncing = false
    settle()
  }

  return {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    setTitle: (title: string) => edit({ title }),
    setInstructions: (instructions: string) => edit({ instructions }),
    /** Saves now instead of after the pause, as on blur. */
    flush: () => void saveText(),
    addFiles(added: F[]) {
      if (state.problem === 'deleted') return
      const lines: string[] = []
      let room = MAX_IMAGES - state.tiles.length
      let overflow = 0
      const tiles: Tile[] = []
      for (const file of added) {
        const refused = refusal(file)
        if (refused) lines.push(fileRefusalCopy(file, refused))
        else if (room <= 0) overflow++
        else {
          room--
          const imageId = newId()
          files.set(imageId, file)
          tiles.push({ id: imageId, status: 'queued', progress: 0, src: options.preview(file), width: null, height: null })
        }
      }
      set({ tiles: [...state.tiles, ...tiles], refused: lines.length || overflow ? { lines, overflow } : null })
      if (tiles.length === 0) return
      if (state.save !== 'pristine') set({ save: 'saving' })
      void ensureCreated().then((ok) => {
        if (ok) pump()
      })
    },
    retry(imageId: string) {
      setTile(imageId, { status: 'queued', progress: 0 })
      pump()
    },
    remove(imageId: string) {
      uploads.get(imageId)?.abort()
      uploads.delete(imageId)
      const wasSent = state.tiles.find((t) => t.id === imageId)?.status !== 'queued'
      drop(imageId)
      if (state.created && wasSent) {
        removals.add(imageId)
        void syncImages()
      }
      pump()
    },
    /** Moves the tile at `from` to `to`, as a drag or the Earlier and Later buttons do. */
    move(from: number, to: number) {
      if (from === to || to < 0 || to >= state.tiles.length) return
      const tiles = [...state.tiles]
      const [tile] = tiles.splice(from, 1)
      tiles.splice(to, 0, tile)
      set({ tiles })
    },
    /** Sends the order shown, once a drag ends or a button moved a tile. */
    commitOrder: () => void syncImages(),
    dismissRefused: () => set({ refused: null }),
    /** Whether leaving now would lose an upload or unsaved text. */
    unsaved: busy,
    dispose() {
      disposed = true
      clearTimeout(saveTimer)
      for (const controller of uploads.values()) controller.abort()
      for (const tile of state.tiles) if (files.has(tile.id)) URL.revokeObjectURL(tile.src)
      listeners.clear()
    },
  }
}
