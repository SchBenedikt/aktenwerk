export type SaveState = 'saved' | 'saving' | 'error'

export type SaveScheduler<T> = {
  schedule: (key: string, item: T) => void
  flush: () => Promise<void>
  pending: () => number
}

export function createSaveScheduler<T>(save: (item: T) => Promise<void>, options: { delay?: number; onChange: (state: SaveState) => void; onError: (error: Error) => void }): SaveScheduler<T> {
  const delay = options.delay ?? 450
  const pending = new Map<string, T>()
  let timer: ReturnType<typeof setTimeout> | undefined
  let queue: Promise<void> = Promise.resolve()

  async function run() {
    while (pending.size) {
      const batch = Array.from(pending.entries())
      for (const [key, item] of batch) {
        if (pending.get(key) !== item) continue
        await save(item)
        if (pending.get(key) === item) pending.delete(key)
      }
    }
  }

  function drain(): Promise<void> {
    const next = queue.then(async () => {
      options.onChange('saving')
      await run()
      if (!pending.size && !timer) options.onChange('saved')
    }).catch(error => {
      options.onChange('error')
      options.onError(error instanceof Error ? error : new Error(String(error)))
    })
    queue = next.then(() => {}, () => {})
    return next
  }

  return {
    schedule(key: string, item: T) {
      pending.set(key, item)
      options.onChange('saving')
      if (!timer) {
        timer = globalThis.setTimeout(() => { timer = undefined; void drain() }, delay)
      }
    },
    async flush() {
      if (timer) { globalThis.clearTimeout(timer); timer = undefined }
      if (!pending.size) { await queue; return }
      await drain()
    },
    pending: () => pending.size,
  }
}
