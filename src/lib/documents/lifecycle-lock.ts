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
