import { withDocumentLock } from '../lifecycle-lock'
import { publishDocumentChange, subscribeToLibrary } from '../library-channel'
import { normalizeDocumentName } from '../limits'
import type { IndexeddbPersistence } from 'y-indexeddb'
import { Doc, encodeStateAsUpdate } from 'yjs'
import { snapshotRevision } from '../package'
import { openAssetRepository, deleteDocumentAssets } from '../assets'
import {
  attachDocumentAssets,
  setDocumentRecoveryAssets,
  captureRevisionSnapshot,
} from '../working'
import type {
  DocumentInfo,
  DocumentPersistence,
  DocumentStorage,
} from '../storage'

const databases = new WeakMap<IDBFactory, Promise<IDBDatabase>>()

function database(): Promise<IDBDatabase> {
  const factory = indexedDB
  const existing = databases.get(factory)
  if (existing) return existing
  const connection = new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open('concept-documents', 1)
    request.onupgradeneeded = () =>
      request.result.createObjectStore('documents', { keyPath: 'id' })
    request.onsuccess = () => {
      const db = request.result
      const invalidate = () => {
        if (databases.get(factory) === connection) databases.delete(factory)
      }
      db.onversionchange = () => {
        db.close()
        invalidate()
      }
      db.onclose = invalidate
      resolve(db)
    }
    request.onerror = () => reject(request.error)
  })
  databases.set(factory, connection)
  void connection.catch(() => {
    if (databases.get(factory) === connection) databases.delete(factory)
  })
  return connection
}

async function query<T>(
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await database()
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('documents', mode)
    const request = action(transaction.objectStore('documents'))
    transaction.oncomplete = () => {
      resolve(request.result)
    }
    transaction.onabort = () => {
      reject(transaction.error ?? request.error)
    }
    transaction.onerror = () => {
      reject(transaction.error ?? request.error)
    }
  })
}

function isSameDocument(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((item, index) => isSameDocument(item, b[index]))
    )
  }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const aRecord = a as Record<string, unknown>
    const bRecord = b as Record<string, unknown>
    const aKeys = Object.keys(aRecord).filter(
      (key) => aRecord[key] !== undefined,
    )
    const bKeys = Object.keys(bRecord).filter(
      (key) => bRecord[key] !== undefined,
    )
    return (
      aKeys.length === bKeys.length &&
      aKeys.every((key) => isSameDocument(aRecord[key], bRecord[key]))
    )
  }
  return false
}

const activeSessions = new Map<string, Set<DocumentPersistence>>()

function documentDatabaseName(id: string) {
  return `concept-document:${id}`
}

async function removeDocumentContent(id: string) {
  await Promise.all(
    [...(activeSessions.get(id) ?? [])].map((session) => session.destroy()),
  )
  // y-indexeddb clearData() does not await the underlying database deletion.
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(documentDatabaseName(id))
    request.onsuccess = () => resolve()
    request.onerror = () => reject(request.error)
    request.onblocked = () =>
      reject(
        new Error(
          'Close other tabs using this document and try deleting again.',
        ),
      )
  })
}

function openDocument(id: string, doc: Doc): DocumentPersistence {
  const sessions = activeSessions.get(id) ?? new Set<DocumentPersistence>()
  activeSessions.set(id, sessions)
  const assets = openAssetRepository(id, {
    async assertWritable() {
      if (
        !(await query<DocumentInfo | undefined>('readonly', (store) =>
          store.get(id),
        ))
      )
        throw new Error('Document not found')
    },
  })
  const detachAssets = attachDocumentAssets(doc, assets)
  let persistence: IndexeddbPersistence | undefined
  let closed = false
  let closing: Promise<void> | undefined
  let writeFailed = false
  let releaseContentLock: (() => void) | undefined
  let contentLockReleased: Promise<void> = Promise.resolve()
  let contentLock = Promise.resolve()
  if (typeof navigator !== 'undefined' && 'locks' in navigator) {
    const { promise, resolve, reject } = Promise.withResolvers<void>()
    contentLock = promise
    contentLockReleased = navigator.locks
      .request(`concept-content:${id}`, { mode: 'shared' }, async () => {
        const released = Promise.withResolvers<void>()
        releaseContentLock = released.resolve
        resolve()
        await released.promise
      })
      .catch(reject)
  }
  const ensureOpen = () => {
    if (closed) throw new Error('Document closed')
  }
  let started = false
  const whenSynced = withDocumentLock(id, async () => {
    started = true
    ensureOpen()
    await contentLock
    ensureOpen()
    const document = await query<DocumentInfo | undefined>(
      'readonly',
      (store) => store.get(id),
    )
    if (!document) throw new Error('Document not found')
    setDocumentRecoveryAssets(doc, document.recoveryMissingAssets ?? [])
    ensureOpen()
    const { IndexeddbPersistence } = await import('y-indexeddb')
    ensureOpen()
    persistence = new IndexeddbPersistence(documentDatabaseName(id), doc)
    await persistence.whenSynced
    if (persistence.db) {
      persistence.db.addEventListener('abort', () => {
        writeFailed = true
      })
      persistence.db.onversionchange = () => {
        void session.destroy()
      }
    }
  })
  void whenSynced.catch(() => {
    void contentLock.finally(() => releaseContentLock?.()).catch(() => {})
    releaseContentLock?.()
    detachAssets()
    assets.close()
    sessions.delete(session)
    if (sessions.size === 0 && activeSessions.get(id) === sessions)
      activeSessions.delete(id)
  })
  const session: DocumentPersistence & { contentLock?: Promise<void> } = {
    whenSynced,
    contentLock: contentLockReleased.catch(() => {}),
    async flush() {
      await whenSynced
      await assets.flush()
      const db = persistence?.db
      if (!db) throw new Error('Local storage is unavailable.')
      await new Promise<void>((resolve, reject) => {
        const transaction = db.transaction('updates', 'readonly')
        transaction.objectStore('updates').count()
        transaction.oncomplete = () => resolve()
        transaction.onabort = transaction.onerror = () =>
          reject(transaction.error ?? new Error('Could not save locally.'))
      })
      if (writeFailed)
        await new Promise<void>((resolve, reject) => {
          const transaction = db.transaction('updates', 'readwrite')
          transaction.objectStore('updates').add(encodeStateAsUpdate(doc))
          transaction.oncomplete = () => {
            writeFailed = false
            resolve()
          }
          transaction.onabort = transaction.onerror = () =>
            reject(transaction.error ?? new Error('Could not save locally.'))
        })
    },
    destroy() {
      closed = true
      detachAssets()
      assets.close()
      closing ??= (
        started
          ? whenSynced.catch(() => {}).then(() => persistence?.destroy())
          : Promise.resolve()
      )
        .then(() => {})
        .finally(async () => {
          void contentLock.finally(() => releaseContentLock?.()).catch(() => {})
          releaseContentLock?.()
          await contentLockReleased.catch(() => {})
          detachAssets()
          assets.close()
          sessions.delete(session)
          if (sessions.size === 0 && activeSessions.get(id) === sessions)
            activeSessions.delete(id)
        })
      return closing
    },
  }
  sessions.add(session)
  return session
}

export const localDocumentStorage: DocumentStorage & {
  createStaged: () => Promise<DocumentInfo>
  put: (document: DocumentInfo) => Promise<void>
  patch: (
    id: string,
    update: (document: DocumentInfo) => DocumentInfo,
    initial?: DocumentInfo,
  ) => Promise<DocumentInfo>
  patchMany: (
    entries: Array<{
      id: string
      update: (document: DocumentInfo) => DocumentInfo
      initial?: DocumentInfo
    }>,
  ) => Promise<Array<DocumentInfo>>
  clearContent: (id: string) => Promise<void>
} = {
  async createStaged() {
    const document: DocumentInfo = {
      id: crypto.randomUUID(),
      name: 'Untitled document',
      updatedAt: Date.now(),
      importing: true,
    }
    await query('readwrite', (store) => store.add(document))
    return document
  },
  async put(document) {
    await query('readwrite', (store) => store.put(document))
    if (!document.importing) publishDocumentChange({ type: 'upsert', document })
  },
  async patch(id, update, initial) {
    const db = await database()
    const document = await new Promise<DocumentInfo>((resolve, reject) => {
      const transaction = db.transaction('documents', 'readwrite')
      const store = transaction.objectStore('documents')
      const request: IDBRequest<DocumentInfo | undefined> = store.get(id)
      let updated: DocumentInfo | undefined
      request.onsuccess = () => {
        const current = request.result ?? initial
        if (!current) {
          transaction.abort()
          return
        }
        updated = update(current)
        store.put(updated)
      }
      transaction.oncomplete = () => {
        if (updated) resolve(updated)
      }
      transaction.onabort = transaction.onerror = () =>
        reject(transaction.error ?? new Error('Document not found'))
    })
    if (!document.importing) publishDocumentChange({ type: 'upsert', document })
    return document
  },
  async patchMany(entries) {
    if (!entries.length) return []
    const grouped = new Map<
      string,
      {
        initial?: DocumentInfo
        updates: Array<(document: DocumentInfo) => DocumentInfo>
      }
    >()
    for (const entry of entries) {
      const group = grouped.get(entry.id)
      if (group) group.updates.push(entry.update)
      else
        grouped.set(entry.id, {
          initial: entry.initial,
          updates: [entry.update],
        })
    }
    const db = await database()
    const written = await new Promise<Array<DocumentInfo>>(
      (resolve, reject) => {
        const transaction = db.transaction('documents', 'readwrite')
        const store = transaction.objectStore('documents')
        const results: Array<DocumentInfo> = []
        let failure: unknown
        const fail = (error: unknown) => {
          failure ??= error
          transaction.abort()
        }
        for (const [id, group] of grouped) {
          const request: IDBRequest<DocumentInfo | undefined> = store.get(id)
          request.onsuccess = () => {
            try {
              const existing = request.result
              let current = existing ?? group.initial
              if (!current) return
              for (const update of group.updates) current = update(current)
              if (!existing || !isSameDocument(existing, current)) {
                store.put(current)
                results.push(current)
              }
            } catch (error) {
              fail(error)
            }
          }
        }
        transaction.oncomplete = () => resolve(results)
        transaction.onabort = () =>
          reject(
            failure ??
              transaction.error ??
              new Error('Could not update documents'),
          )
        transaction.onerror = (event) => {
          const requestError = (event.target as IDBRequest | null)?.error
          reject(
            failure ??
              requestError ??
              transaction.error ??
              new Error('Could not update documents'),
          )
        }
      },
    )
    const published = written.filter((document) => !document.importing)
    if (published.length === 1)
      publishDocumentChange({ type: 'upsert', document: published[0] })
    else if (published.length > 1)
      publishDocumentChange({
        type: 'batch',
        changes: published.map((document) => ({
          type: 'upsert' as const,
          document,
        })),
      })
    return written
  },
  async clearContent(id) {
    if (typeof navigator === 'undefined' || !('locks' in navigator)) return
    await navigator.locks.request(
      `concept-content:${id}`,
      { ifAvailable: true },
      async (lock) => {
        if (!lock || activeSessions.get(id)?.size) return
        const document = await localDocumentStorage.get(id)
        if (
          document?.drive &&
          !document.drive.offlineAvailable &&
          !document.drive.dirty
        ) {
          const doc = new Doc()
          const { IndexeddbPersistence } = await import('y-indexeddb')
          const cached = new IndexeddbPersistence(documentDatabaseName(id), doc)
          const assets = openAssetRepository(id)
          const detachAssets = attachDocumentAssets(doc, assets)
          let matches = false
          try {
            await cached.whenSynced
            const name =
              doc.getMap<string>('metadata').get('name') ?? document.name
            matches =
              encodeStateAsUpdate(doc).byteLength === 2 ||
              (await snapshotRevision(
                await captureRevisionSnapshot(name, doc),
              )) === document.drive.savedRevision
          } finally {
            await cached.destroy()
            detachAssets()
            assets.close()
            doc.destroy()
          }
          // A new open can queue behind our exclusive content lock while the
          // checkpoint is inspected. Leave its cache and session intact.
          if (matches) {
            if (!activeSessions.get(id)?.size) await removeDocumentContent(id)
          } else
            await localDocumentStorage.patch(id, (current) => ({
              ...current,
              drive: current.drive
                ? { ...current.drive, dirty: true }
                : undefined,
            }))
        }
      },
    )
  },
  subscribe: subscribeToLibrary,
  async list() {
    const documents = await query<Array<DocumentInfo>>('readonly', (store) =>
      store.getAll(),
    )
    return documents
      .filter((document) => !document.importing)
      .sort((a, b) => b.updatedAt - a.updatedAt)
  },
  get: (id) =>
    query<DocumentInfo | undefined>('readonly', (store) => store.get(id)),
  async create() {
    const document: DocumentInfo = {
      id: crypto.randomUUID(),
      name: 'Untitled document',
      updatedAt: Date.now(),
    }
    await query('readwrite', (store) => store.add(document))
    if (!document.importing) publishDocumentChange({ type: 'upsert', document })
    return document
  },
  async rename(id, name) {
    const normalized = normalizeDocumentName(name)
    if (normalized === undefined) throw new Error('Invalid document name')
    return this.patch(id, (current) => ({
      ...current,
      name: normalized,
      updatedAt: Date.now(),
    }))
  },
  async delete(id) {
    await withDocumentLock(id, async () => {
      const document = await query<DocumentInfo | undefined>(
        'readonly',
        (store) => store.get(id),
      )
      if (!document) throw new Error('Document not found')
      await removeDocumentContent(id)
      await deleteDocumentAssets(id, { alreadyLocked: true })
      await query('readwrite', (store) => store.delete(id))
      publishDocumentChange({ type: 'delete', id })
    })
  },
  open: openDocument,
}
