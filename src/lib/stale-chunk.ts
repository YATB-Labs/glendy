const KEY = 'glendy:stale-chunk-reload'

let pending = false

const session = () => {
  if (typeof window === 'undefined') return undefined
  try {
    return window.sessionStorage
  } catch {
    return undefined
  }
}

export function reloadForStaleChunk() {
  const store = session()
  if (!store || store.getItem(KEY)) return false
  store.setItem(KEY, '1')
  pending = true
  window.location.reload()
  return true
}

export function staleChunkReloadPending() {
  return pending
}

export function clearStaleChunkReload() {
  pending = false
  session()?.removeItem(KEY)
}

if (typeof window !== 'undefined') {
  window.addEventListener('vite:preloadError', (event) => {
    if (reloadForStaleChunk()) event.preventDefault()
  })
}
