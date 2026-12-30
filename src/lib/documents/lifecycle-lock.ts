const lifecycleTasks = new Map<string, Promise<unknown>>()

function lockName(id: string) {
  return `concept-document-lifecycle:${id}`
}

// Document and asset persistence share one queue, including browsers without Web Locks.
export function withDocumentLock<T>(
  id: string,
  task: () => Promise<T>,
): Promise<T> {
  if (typeof navigator !== 'undefined' && 'locks' in navigator)
    return navigator.locks.request(lockName(id), task)
  const previous = lifecycleTasks.get(id) ?? Promise.resolve()
  const current = previous.catch(() => {}).then(task)
  lifecycleTasks.set(id, current)
  void current
    .finally(() => {
      if (lifecycleTasks.get(id) === current) lifecycleTasks.delete(id)
    })
    .catch(() => {})
  return current
}

// Staging opens document and asset persistence, which acquire their own lifecycle lock.
export function withDriveCopyLock<T>(id: string, task: () => Promise<T>) {
  return withDocumentLock(`drive-copy:${id}`, task)
}

export async function tryWithDriveCopyLock(
  id: string,
  task: () => Promise<void>,
) {
  const key = `drive-copy:${id}`
  if (typeof navigator !== 'undefined' && 'locks' in navigator) {
    await navigator.locks.request(
      lockName(key),
      { ifAvailable: true },
      async (lock) => {
        if (lock) await task()
      },
    )
  } else if (!lifecycleTasks.has(key)) {
    await withDocumentLock(key, task)
  }
}

// Holds the drive-copy lock of every id that is currently free while task runs,
// skipping ids with an in-progress drive copy. Acquisition never queues, so
// holding several locks at once cannot deadlock against single-lock holders,
// and task must not acquire further lifecycle locks while they are held.
export async function withAvailableDriveCopyLocks<T>(
  ids: Array<string>,
  task: (held: Array<string>) => Promise<T>,
): Promise<T> {
  const unique = [...new Set(ids)]
  if (typeof navigator !== 'undefined' && 'locks' in navigator) {
    const granted = new Set<string>()
    const gate = Promise.withResolvers<void>()
    const requests = unique.map((id) => {
      const decided = Promise.withResolvers<void>()
      const request = navigator.locks.request(
        lockName(`drive-copy:${id}`),
        { ifAvailable: true },
        async (lock) => {
          if (lock) {
            granted.add(id)
            decided.resolve()
            await gate.promise
          } else decided.resolve()
        },
      )
      return { decided: decided.promise, request }
    })
    await Promise.all(requests.map((entry) => entry.decided))
    try {
      return await task(unique.filter((id) => granted.has(id)))
    } finally {
      gate.resolve()
      await Promise.all(requests.map((entry) => entry.request.catch(() => {})))
    }
  }
  const held: Array<string> = []
  const releases: Array<() => void> = []
  for (const id of unique) {
    const key = `drive-copy:${id}`
    if (lifecycleTasks.has(key)) continue
    const pending = Promise.withResolvers<void>()
    lifecycleTasks.set(key, pending.promise)
    held.push(id)
    releases.push(() => {
      pending.resolve()
      if (lifecycleTasks.get(key) === pending.promise)
        lifecycleTasks.delete(key)
    })
  }
  try {
    return await task(held)
  } finally {
    for (const release of releases) release()
  }
}
