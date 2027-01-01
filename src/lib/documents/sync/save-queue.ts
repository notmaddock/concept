export const saveTiming = { idleMs: 3000, maxWaitMs: 60_000 }

export interface SaveQueueOptions {
  isStopped: () => boolean
  isReadOnly: () => boolean
  hasDrive: () => boolean
  isDirty: () => boolean
  getPhase: () => string
  execute: (checkRemote: boolean) => Promise<void>
  onFailure: (error: unknown) => void
  onSettled: () => void
}

export interface SaveQueue {
  readonly sizeBlocked: boolean
  readonly isRunning: boolean
  schedule: () => void
  sync: (checkRemote?: boolean) => Promise<void>
  requestUrgentSave: () => void
  cancel: () => void
  setSizeBlocked: (blocked: boolean) => void
  clearFollowUpFlags: () => void
  scheduleRetry: () => void
  resetRetry: () => void
  drain: () => Promise<void>
}

export function createSaveQueue(options: SaveQueueOptions): SaveQueue {
  const {
    isStopped,
    isReadOnly,
    hasDrive,
    isDirty,
    getPhase,
    execute,
    onFailure,
    onSettled,
  } = options

  let running: Promise<void> | undefined
  let idle: ReturnType<typeof setTimeout> | undefined
  let deadline: ReturnType<typeof setTimeout> | undefined
  let retryCount = 0
  let sizeBlocked = false
  let urgent = false
  let reconcileAgain = false

  const schedule = () => {
    if (isStopped() || !hasDrive() || isReadOnly() || sizeBlocked) return
    clearTimeout(idle)
    idle = setTimeout(() => {
      void sync()
    }, saveTiming.idleMs)
    deadline ??= setTimeout(() => {
      deadline = undefined
      void sync()
    }, saveTiming.maxWaitMs)
  }

  const sync = (checkRemote = false): Promise<void> => {
    if (running) {
      if (checkRemote && hasDrive()) reconcileAgain = true
      return running
    }
    if (
      isStopped() ||
      (!isDirty() && (!checkRemote || !hasDrive())) ||
      (hasDrive() && sizeBlocked && !checkRemote)
    )
      return Promise.resolve()
    clearTimeout(idle)
    clearTimeout(deadline)
    deadline = undefined
    sizeBlocked = false
    running = execute(checkRemote)
      .catch((error: unknown) => onFailure(error))
      .finally(() => {
        running = undefined
        if (!isStopped() && (urgent || reconcileAgain)) {
          const check = reconcileAgain
          urgent = false
          reconcileAgain = false
          void sync(check)
          return
        }
        onSettled()
        if (isDirty() && !isStopped() && getPhase() === 'pending') schedule()
      })
    return running
  }

  const requestUrgentSave = () => {
    if (running) urgent = true
    else void sync()
  }

  const cancel = () => {
    clearTimeout(idle)
    clearTimeout(deadline)
    deadline = undefined
  }

  const setSizeBlocked = (blocked: boolean) => {
    sizeBlocked = blocked
    if (blocked) {
      cancel()
      urgent = false
      reconcileAgain = false
    }
  }

  const clearFollowUpFlags = () => {
    urgent = false
    reconcileAgain = false
  }

  const scheduleRetry = () => {
    clearTimeout(idle)
    idle = setTimeout(
      () => {
        void sync(true)
      },
      Math.min(60_000, 1000 * 2 ** Math.min(retryCount++, 6)),
    )
  }

  const resetRetry = () => {
    retryCount = 0
  }

  const drain = () => running ?? Promise.resolve()

  return {
    get sizeBlocked() {
      return sizeBlocked
    },
    get isRunning() {
      return running !== undefined
    },
    schedule,
    sync,
    requestUrgentSave,
    cancel,
    setSizeBlocked,
    clearFollowUpFlags,
    scheduleRetry,
    resetRetry,
    drain,
  }
}
