const RAF_ATTEMPTS = 5
const BASE_DELAY_MS = 50
const MAX_DELAY_MS = 250
const WINDOW_MS = 12_000

export type ConnectScheduler = {
  schedule: () => void
  resetAttempts: () => void
  cancel: () => void
}

/**
 * Retries `connect` on animation frames, then backs off exponentially. Editors
 * mount after the navigation effect runs, so the first attempts need to be
 * immediate while a slow mount still gets a bounded number of retries.
 */
export function createConnectScheduler(connect: () => void): ConnectScheduler {
  const startedAt = Date.now()
  let frame = 0
  let timer = 0
  let attempts = 0
  let cancelled = false

  function schedule() {
    if (cancelled || Date.now() - startedAt > WINDOW_MS) return
    if (attempts < RAF_ATTEMPTS) {
      frame = requestAnimationFrame(connect)
    } else {
      timer = window.setTimeout(
        connect,
        Math.min(MAX_DELAY_MS, BASE_DELAY_MS * 2 ** (attempts - RAF_ATTEMPTS)),
      )
    }
    attempts += 1
  }

  return {
    schedule,
    resetAttempts() {
      attempts = 0
    },
    cancel() {
      cancelled = true
      cancelAnimationFrame(frame)
      window.clearTimeout(timer)
    },
  }
}
