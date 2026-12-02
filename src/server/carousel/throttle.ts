/**
 * Saves what `read` gives, one save at a time with the newest waiting: at most once every `ms` unless `now`, and only
 * when its key changed. `saved` is the last value saved; `done` waits for the saves.
 */
export function throttledSaves<T>(save: (value: T) => Promise<void>, ms: number) {
  let checkedAt = -Infinity
  let key = ''
  let next: { value: T } | null = null
  let saving: Promise<void> | null = null
  let saved: T | undefined
  return {
    check(now: boolean, read: () => { value: T; key: string }) {
      if (!now && Date.now() - checkedAt < ms) return
      checkedAt = Date.now()
      const fresh = read()
      if (fresh.key === key) return
      key = fresh.key
      next = { value: fresh.value }
      saving ??= (async () => {
        while (next) {
          const { value } = next
          next = null
          await save(value)
          saved = value
        }
        saving = null
      })()
    },
    get saved() {
      return saved
    },
    done: async () => {
      while (saving) await saving
    },
  }
}
