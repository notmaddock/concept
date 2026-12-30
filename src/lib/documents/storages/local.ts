import { matchesDriveAccount } from '../drive/account'
import { withDocumentLock } from '../lifecycle-lock'
import { publishDocumentChange, subscribeToLibrary } from '../library-channel'
import type { IndexeddbPersistence } from 'y-indexeddb'
import { encodeStateAsUpdate } from 'yjs'
import type { Doc } from 'yjs'
import { documentDatabaseName, inspectCheckpoint } from './checkpoint'
import { openAssetRepository, deleteDocumentAssets } from '../assets'
import { attachDocumentAssets, setDocumentRecoveryAssets } from '../working'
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

type LocalSession = Required<DocumentPersistence> & {
  contentLock: Promise<void>
  readonly closing: Promise<void> | undefined
}

const activeSessions = new Map<string, Set<LocalSession>>()

async function removeDocumentContent(id: string) {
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

async function removeDocumentRegistration(id: string) {
  await deleteDocumentAssets(id, { alreadyLocked: true })
  await query('readwrite', (store) => store.delete(id))
  publishDocumentChange({ type: 'delete', id })
}

async function preserveDriveDocument(id: string, accountId?: string) {
  await patchDocument(id, (current) => {
    const { drive } = current
    if (!drive || !matchesDriveAccount(current, accountId)) return current
    return {
      ...current,
      drive: { ...drive, dirty: true, accountId: drive.accountId ?? accountId },
    }
  })
}

async function evictDriveContent(
  id: string,
  disconnect?: { accountId: string },
) {
  await withDocumentLock(id, async () => {
    const inspect = async (lock: Lock | null) => {
      const document = await localDocumentStorage.get(id)
      if (!document?.drive || document.importing) return
      const { drive } = document
      if (disconnect) {
        if (!matchesDriveAccount(document, disconnect.accountId)) return
      } else if (drive.offlineAvailable || drive.dirty) return

      if (drive.dirty || !lock || activeSessions.get(id)?.size) {
        if (disconnect) await preserveDriveDocument(id, disconnect.accountId)
        return
      }
      const checkpoint = await inspectCheckpoint(document).catch(
        () => 'unverified',
      )
      // A listing may never have been opened, or normal eviction already
      // removed the verified checkpoint while retaining its metadata.
      if (checkpoint === 'missing' && !disconnect) return
      const removable =
        checkpoint === 'clean' ||
        checkpoint === 'missing' ||
        (!disconnect && checkpoint === 'empty')
      // A same-tab open can queue while the checkpoint is being read.
      if (removable && !activeSessions.get(id)?.size) {
        if (checkpoint !== 'missing') await removeDocumentContent(id)
        if (disconnect) await removeDocumentRegistration(id)
        return
      }
      if (removable && !disconnect) return
      await preserveDriveDocument(id, disconnect?.accountId)
    }
    if (typeof navigator === 'undefined' || !('locks' in navigator)) {
      if (disconnect) await inspect(null)
      return
    }
    await navigator.locks.request(
      `concept-content:${id}`,
      { ifAvailable: true },
      inspect,
    )
  })
}

function openDocument(id: string, doc: Doc): DocumentPersistence {
  const sessions = activeSessions.get(id) ?? new Set<LocalSession>()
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
  const session: LocalSession = {
    whenSynced,
    contentLock: contentLockReleased.catch(() => {}),
    get closing() {
      return closing
    },
    async flush() {
      const currentClosing = () => closing
      if (currentClosing()) return currentClosing()
      try {
        await whenSynced
        if (currentClosing()) return currentClosing()
        await assets.flush()
      } catch (error) {
        const pendingClose = currentClosing()
        if (
          pendingClose &&
          error instanceof Error &&
          (error.message === 'Document closed' ||
            error.message === 'Asset repository closed')
        )
          return pendingClose
        throw error
      }
      if (currentClosing()) return currentClosing()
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

async function patchDocument(
  id: string,
  update: (document: DocumentInfo) => DocumentInfo,
  initial?: DocumentInfo,
) {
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
}

export const localDocumentStorage: DocumentStorage & {
  createStaged: () => Promise<DocumentInfo>
  put: (document: DocumentInfo) => Promise<void>
  patch: (
    id: string,
    update: (document: DocumentInfo) => DocumentInfo,
    initial?: DocumentInfo,
  ) => Promise<DocumentInfo>
  clearContent: (id: string) => Promise<void>
  flushDriveDocument: (id: string, accountId: string) => Promise<void>
  clearDriveCopy: (id: string, accountId: string) => Promise<void>
  retainDriveCopy: (id: string, accountId: string) => Promise<void>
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
    await withDocumentLock(document.id, () =>
      query('readwrite', (store) => store.put(document)),
    )
    if (!document.importing) publishDocumentChange({ type: 'upsert', document })
  },
  patch: (id, update, initial) =>
    withDocumentLock(id, () => patchDocument(id, update, initial)),
  clearContent: (id) => evictDriveContent(id),
  async flushDriveDocument(id, accountId) {
    // Flush outside the lifecycle lock: pending asset writes acquire it too.
    const sessions = [...(activeSessions.get(id) ?? [])]
    try {
      await Promise.all(
        sessions.map((session) => session.closing ?? session.flush()),
      )
    } catch {
      await localDocumentStorage.retainDriveCopy(id, accountId)
      throw new Error(
        'Could not save changes locally. Keep this tab open and try disconnecting again.',
      )
    }
  },
  clearDriveCopy: (id, accountId) => evictDriveContent(id, { accountId }),
  retainDriveCopy: (id, accountId) =>
    withDocumentLock(id, () => preserveDriveDocument(id, accountId)),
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
  rename(id, name) {
    return this.patch(id, (current) => ({
      ...current,
      name: name.trim() || 'Untitled document',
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
      await Promise.all(
        [...(activeSessions.get(id) ?? [])].map((session) => session.destroy()),
      )
      await removeDocumentContent(id)
      await removeDocumentRegistration(id)
    })
  },
  open: openDocument,
}
