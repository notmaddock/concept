import { snapshotRevision } from '../package'
import type { RevisionSnapshot } from '../package/types'
import type { RealtimeState } from '../realtime/realtime'
import { createListenerSet } from '#/lib/listener'

export interface SaveStatus {
  phase:
    | 'loading'
    | 'local'
    | 'synced'
    | 'pending'
    | 'saving'
    | 'reconciling'
    | 'offline'
    | 'auth-required'
    | 'error'
    | 'missing-assets'
  lastSyncedAt?: number
  etag?: string
  remoteRevision?: string
  revision?: string
  size?: number
  error?: string
  offlineAvailable?: boolean
  readOnly?: boolean
  realtime?: RealtimeState
}

const emptyStatus: SaveStatus = { phase: 'loading' }
const statuses = new Map<string, SaveStatus>()
const saveStatusListeners = createListenerSet()

export const subscribeSaveStatus = (listener: () => void) =>
  saveStatusListeners.subscribe(listener)

export const getSaveStatus = (id: string) => statuses.get(id) ?? emptyStatus

export function setSaveStatus(id: string, status: SaveStatus) {
  statuses.set(id, status)
  saveStatusListeners.notify()
}

export function clearSaveStatus(id: string) {
  if (statuses.delete(id)) saveStatusListeners.notify()
}

const revisionMetadataRequests = new Set<string>()

export function hasRevisionMetadataRequest(id: string): boolean {
  return revisionMetadataRequests.has(id)
}

export function setRevisionMetadataRequest(id: string, requested: boolean) {
  if (requested) revisionMetadataRequests.add(id)
  else revisionMetadataRequests.delete(id)
}

export interface SaveStatusReporterOptions {
  id: string
  background: boolean
  isStopped: () => boolean
  isReadOnly: () => boolean
  getEtag: () => string | undefined
  getVersion: () => number
  content: () => Promise<RevisionSnapshot>
}

export interface SaveStatusReporter {
  readonly revisionMetadataRequested: boolean
  getStatus: () => SaveStatus
  setStatus: (status: SaveStatus) => void
  publish: (phase: SaveStatus['phase'], error?: string) => void
  setRevisionMetadataRequested: (requested: boolean) => void
  invalidateMetadata: () => void
  refreshRevisionMetadata: () => void
}

const transientPhases: ReadonlyArray<SaveStatus['phase']> = [
  'loading',
  'saving',
  'pending',
  'reconciling',
]

export function createSaveStatusReporter(
  options: SaveStatusReporterOptions,
): SaveStatusReporter {
  const {
    id,
    background,
    isStopped,
    isReadOnly,
    getEtag,
    getVersion,
    content,
  } = options

  let backgroundStatus: SaveStatus = { phase: 'loading' }
  let metadataVersion = 0
  let revisionMetadataRequested = false
  let revisionMetadataCache:
    { version: number; revision: string; size: number } | undefined

  const getStatus = () => (background ? backgroundStatus : getSaveStatus(id))

  const setStatus = (status: SaveStatus) => {
    if (background) backgroundStatus = status
    else setSaveStatus(id, status)
  }

  const refreshRevisionMetadata = () => {
    if (background || isStopped()) return
    const phase = getStatus().phase
    if (transientPhases.includes(phase)) return
    const status = getStatus()
    const cached = revisionMetadataCache
    if (
      cached &&
      getVersion() === cached.version &&
      status.revision === cached.revision &&
      status.size === cached.size
    )
      return
    const version = ++metadataVersion
    const docVersion = getVersion()
    void content()
      .then(async (snapshot) => ({
        snapshot,
        revision: await snapshotRevision(snapshot),
      }))
      .then(({ snapshot, revision }) => {
        if (isStopped() || version !== metadataVersion) return
        const size =
          snapshot.update.byteLength +
          snapshot.assets.reduce(
            (total, asset) => total + asset.descriptor.byteLength,
            0,
          )
        revisionMetadataCache = {
          version: docVersion,
          revision,
          size,
        }
        setStatus({
          ...getStatus(),
          size,
          revision,
        })
      })
      .catch(() => {})
  }

  const publish = (phase: SaveStatus['phase'], error?: string) => {
    if (isStopped()) return
    const requested = !background && revisionMetadataRequested
    const status: SaveStatus = {
      ...getStatus(),
      phase,
      error,
      etag: getEtag(),
      readOnly: isReadOnly(),
    }
    if (!requested) {
      status.revision = undefined
      status.size = undefined
    }
    setStatus(status)
    if (transientPhases.includes(phase)) return
    if (!requested) return
    void refreshRevisionMetadata()
  }

  const setRevisionMetadataRequested = (requested: boolean) => {
    if (background) return
    if (revisionMetadataRequested === requested) return
    revisionMetadataRequested = requested
    ++metadataVersion
    if (requested) {
      void refreshRevisionMetadata()
    } else if (
      getStatus().revision !== undefined ||
      getStatus().size !== undefined
    ) {
      setStatus({
        ...getStatus(),
        revision: undefined,
        size: undefined,
      })
    }
  }

  const invalidateMetadata = () => {
    ++metadataVersion
  }

  return {
    get revisionMetadataRequested() {
      return revisionMetadataRequested
    },
    getStatus,
    setStatus,
    publish,
    setRevisionMetadataRequested,
    invalidateMetadata,
    refreshRevisionMetadata,
  }
}
