import { createAuthClient } from 'better-auth/client'
import { createListenerSet } from '#/lib/listener'
import type { ListenerSet } from '#/lib/listener'

const authClient = createAuthClient()
type SessionState = {
  accountId?: string
  configured: boolean
  revision: number
  loading?: Promise<void>
  listeners: ListenerSet
}
const hot = import.meta.hot?.data as { driveSession?: SessionState } | undefined
const state: SessionState = hot?.driveSession ?? {
  configured: true,
  revision: 0,
  listeners: createListenerSet(),
}
if (hot) hot.driveSession = state

let token: { value: string; expiresAt: number } | undefined
let tokenRequest:
  { promise: Promise<string>; forceRefresh: boolean } | undefined
let refreshRequired = false

function clearToken() {
  token = undefined
  tokenRequest = undefined
  refreshRequired = false
  sessionProfile = undefined
}

export class GoogleDriveAuthError extends Error {
  constructor(message = 'Reconnect Google Drive') {
    super(message)
    this.name = 'GoogleDriveAuthError'
  }
}

export const isGoogleDriveAuthError = (error: unknown) =>
  error instanceof GoogleDriveAuthError
export const isGoogleDriveConnected = () => Boolean(state.accountId)
export const getGoogleDriveAccountId = () => state.accountId
export const isGoogleDriveConfigured = () => state.configured

export interface SessionProfile {
  name?: string
  image?: string
}

let sessionProfile: Promise<SessionProfile | undefined> | undefined

/** Display identity for collaboration presence; failures leave it anonymous. */
export function getSessionProfile(): Promise<SessionProfile | undefined> {
  sessionProfile ??= authClient
    .getSession()
    .then((result) => {
      const user = result.data?.user
      if (!user) return undefined
      return {
        name: user.name || undefined,
        image: user.image || undefined,
      }
    })
    .catch(() => undefined)
  return sessionProfile
}

export function subscribeGoogleDriveAuth(listener: () => void) {
  return state.listeners.subscribe(listener)
}
function notify() {
  state.listeners.notify()
}

export function invalidateGoogleDriveSession() {
  ++state.revision
  clearToken()
  state.accountId = undefined
  notify()
}

export function prepareGoogleDriveAuth(): Promise<void> {
  if (state.loading) return state.loading
  const revision = state.revision
  state.loading = fetch('/api/drive/session', {
    credentials: 'same-origin',
    cache: 'no-store',
    signal: AbortSignal.timeout(15000),
  })
    .then(async (response) => {
      if (response.status !== 503 && !response.ok)
        throw new Error('Could not check the Google Drive connection.')
      const data = (await response.json()) as {
        accountId?: unknown
        connected?: unknown
        configured?: unknown
      }
      if (
        typeof data.connected !== 'boolean' ||
        typeof data.configured !== 'boolean' ||
        (data.connected &&
          (typeof data.accountId !== 'string' || !data.accountId))
      )
        throw new Error('Could not check the Google Drive connection.')
      if (revision !== state.revision) return
      const accountId =
        data.connected && typeof data.accountId === 'string'
          ? data.accountId
          : undefined
      if (!accountId || (state.accountId && state.accountId !== accountId)) {
        ++state.revision
        clearToken()
      }
      state.accountId = accountId
      state.configured = data.configured
      notify()
    })
    .finally(() => {
      state.loading = undefined
    })
  return state.loading
}

export async function connectGoogleDrive() {
  const result = await authClient.signIn.social({
    provider: 'google',
    callbackURL: window.location.href,
  })
  if (result.error)
    throw new GoogleDriveAuthError(
      result.error.message || 'Could not connect Google Drive.',
    )
}

export async function disconnectGoogleDrive() {
  ++state.revision
  clearToken()
  const result = await authClient.signOut()
  if (result.error)
    throw new Error(
      result.error.message || 'Could not disconnect Google Drive.',
    )
  invalidateGoogleDriveSession()
}

function withTokenRefreshLock<T>(task: () => Promise<T>): Promise<T> {
  if (
    typeof navigator !== 'undefined' &&
    'locks' in navigator &&
    typeof navigator.locks.request === 'function'
  ) {
    return navigator.locks.request('concept:google-token-refresh', task)
  }
  return task()
}

function waitForToken(promise: Promise<string>, signal?: AbortSignal) {
  if (!signal) return promise
  if (signal.aborted) return Promise.reject(signal.reason)
  const { promise: result, resolve, reject } = Promise.withResolvers<string>()
  const abort = () => reject(signal.reason)
  signal.addEventListener('abort', abort, { once: true })
  void promise.then(
    (value) => {
      signal.removeEventListener('abort', abort)
      resolve(value)
    },
    (error: unknown) => {
      signal.removeEventListener('abort', abort)
      reject(error)
    },
  )
  return result
}

export function getGoogleDriveToken({
  forceRefresh = false,
  signal,
}: {
  forceRefresh?: boolean
  signal?: AbortSignal
} = {}): Promise<string> {
  if (signal?.aborted) return Promise.reject(signal.reason)
  if (forceRefresh) refreshRequired = true
  if (tokenRequest) {
    const pending =
      forceRefresh && !tokenRequest.forceRefresh
        ? tokenRequest.promise
            .catch(() => {})
            .then(() => getGoogleDriveToken({ forceRefresh: true, signal }))
        : tokenRequest.promise
    return waitForToken(pending, signal)
  }
  if (!refreshRequired && token && token.expiresAt > Date.now() + 60000)
    return Promise.resolve(token.value)
  const refresh = refreshRequired || Boolean(token)
  const revision = state.revision
  const promise = withTokenRefreshLock(async () => {
    if (revision !== state.revision) throw new GoogleDriveAuthError()
    if (!refreshRequired && token && token.expiresAt > Date.now() + 60000)
      return token.value
    const response = await fetch('/api/drive/token', {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(refresh ? { forceRefresh: true } : {}),
      signal: AbortSignal.timeout(15000),
    })
    if (revision !== state.revision) throw new GoogleDriveAuthError()
    if (response.status === 401) {
      invalidateGoogleDriveSession()
      throw new GoogleDriveAuthError()
    }
    if (!response.ok)
      throw new Error('Google Drive is temporarily unavailable.')
    const data = (await response.json()) as {
      accountId?: unknown
      accessToken?: unknown
      expiresAt?: unknown
    }
    if (revision !== state.revision) throw new GoogleDriveAuthError()
    if (
      typeof data.accountId !== 'string' ||
      !data.accountId ||
      typeof data.accessToken !== 'string' ||
      !data.accessToken ||
      typeof data.expiresAt !== 'number' ||
      !Number.isFinite(data.expiresAt) ||
      data.expiresAt <= Date.now()
    )
      throw new Error('Could not obtain a valid Google Drive access token.')
    if (state.accountId && state.accountId !== data.accountId) {
      invalidateGoogleDriveSession()
      throw new GoogleDriveAuthError(
        'The Google Drive account changed. Reconnect to continue.',
      )
    }
    const wasConnected = isGoogleDriveConnected()
    state.accountId = data.accountId
    token = { value: data.accessToken, expiresAt: data.expiresAt }
    refreshRequired = false
    state.configured = true
    if (!wasConnected) notify()
    return token.value
  }).finally(() => {
    if (tokenRequest?.promise === promise) tokenRequest = undefined
  })
  tokenRequest = { promise, forceRefresh: refresh }
  return waitForToken(promise, signal)
}
