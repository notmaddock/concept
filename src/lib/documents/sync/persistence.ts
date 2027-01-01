import { applyUpdate } from 'yjs'
import type { Doc } from 'yjs'
import { captureSnapshot } from '../working'
import { parseConcept, decodeUpdate } from '../concept-file'
import { localDocumentStorage } from '../storage'
import type { DocumentInfo, DocumentPersistence } from '../storage'
import type { SaveStatus } from './save-status'

export function documentName(doc: Doc, fallback: string) {
  const name = doc.getMap<string>('metadata').get('name')
  return name?.trim() || fallback
}

export function mergeConcept(doc: Doc, content: string) {
  const file = parseConcept(content)
  applyUpdate(doc, decodeUpdate(file))
  return file.name
}

export interface SyncPersistenceOptions {
  doc: Doc
  info: DocumentInfo
  persistence: DocumentPersistence
  getDirty: () => boolean
  getVersion: () => number
  getEtag: () => string | undefined
  getRemoteFilename: () => string | undefined
  setDirty: (dirty: boolean) => void
  publish: (phase: SaveStatus['phase'], error?: string) => void
  getStatus: () => SaveStatus
  setStatus: (status: SaveStatus) => void
  onFailure: (error: unknown) => void
}

export interface SyncPersistence {
  flush: () => Promise<void>
  flushLocal: () => void
  persistMetadata: (
    drive?: Partial<NonNullable<DocumentInfo['drive']>>,
  ) => Promise<DocumentInfo>
  setOfflineAvailable: (value: boolean) => Promise<void>
  initializeName: () => void
}

export function createSyncPersistence(
  options: SyncPersistenceOptions,
): SyncPersistence {
  const {
    doc,
    info,
    persistence,
    getDirty,
    getVersion,
    getEtag,
    getRemoteFilename,
    setDirty,
    publish,
    getStatus,
    setStatus,
    onFailure,
  } = options

  const flush = () => persistence.flush?.() ?? Promise.resolve()

  const flushLocal = () => {
    const version = getVersion()
    publish('saving')
    void flush()
      .then(() => {
        if (version === getVersion()) {
          setDirty(false)
          publish('local')
        }
      })
      .catch((error: unknown) => {
        if (version === getVersion()) onFailure(error)
      })
  }

  const persistMetadata = async (
    drive?: Partial<NonNullable<DocumentInfo['drive']>>,
  ) => {
    await flush()
    const nextName = documentName(doc, info.name)
    info.name = nextName
    return localDocumentStorage.patch(info.id, (current) => ({
      ...current,
      name: documentName(doc, current.name),
      updatedAt: Date.now(),
      readOnly: info.readOnly ?? current.readOnly,
      drive: current.drive
        ? {
            ...current.drive,
            dirty: getDirty(),
            etag: getEtag(),
            remoteFilename: getRemoteFilename(),
            readOnly: info.drive?.readOnly ?? current.drive.readOnly,
            ...drive,
          }
        : undefined,
    }))
  }

  const setOfflineAvailable = async (value: boolean) => {
    if (value) await captureSnapshot(documentName(doc, info.name), doc)
    await flush()
    await localDocumentStorage.patch(info.id, (current) => ({
      ...current,
      drive: current.drive
        ? { ...current.drive, offlineAvailable: value }
        : undefined,
    }))
    setStatus({
      ...getStatus(),
      offlineAvailable: value,
    })
  }

  const initializeName = () => {
    if (doc.getMap<string>('metadata').get('name') !== info.name) {
      doc.getMap<string>('metadata').set('name', info.name)
    }
  }

  return {
    flush,
    flushLocal,
    persistMetadata,
    setOfflineAvailable,
    initializeName,
  }
}
