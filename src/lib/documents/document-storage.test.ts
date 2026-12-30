import 'fake-indexeddb/auto'
import { Blob as NodeBlob } from 'node:buffer'
import { openAssetRepository } from './assets'
import { IDBDatabase, IDBFactory, IDBObjectStore } from 'fake-indexeddb'
import { applyUpdate, Doc, encodeStateAsUpdate, XmlText } from 'yjs'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  disconnectDriveDocuments,
  documentStorage,
  downloadDocumentRecoveryCopy,
  refreshDriveDocuments,
  setDocumentOfflineAvailable,
} from './document-storage'
import { downloadConcept } from './concept-file'
import type * as conceptFileModule from './concept-file'
import { localDocumentStorage } from './storage'
import { withDriveCopyLock } from './lifecycle-lock'
import type {
  DocumentChange,
  DocumentInfo,
  DocumentPersistence,
} from './storage'
import { documentSessions, getSaveStatus } from './sync'
import { initializeDocument } from './initial-document'
import { serializeConcept } from './serialization'
import { snapshotRevision } from './package'
import { captureSnapshot } from './working'
import {
  getFileMetadata,
  listConceptFiles,
  readConceptFile,
  trashConceptFile,
  updateConceptFile,
} from './drive/api'
import type { DriveFile } from './drive/api'

const auth = vi.hoisted(() => {
  class AuthRequired extends Error {}
  return {
    AuthRequired,
    disconnect: vi.fn(async () => {}),
    getAccountId: vi.fn<() => string | undefined>(() => 'account'),
    prepare: vi.fn(async () => {}),
  }
})

vi.mock('./drive/auth', () => ({
  getGoogleDriveAccountId: auth.getAccountId,
  disconnectGoogleDrive: auth.disconnect,
  prepareGoogleDriveAuth: auth.prepare,
  GoogleDriveAuthError: auth.AuthRequired,
  isGoogleDriveAuthError: (error: unknown) =>
    error instanceof auth.AuthRequired,
  subscribeGoogleDriveAuth: () => () => {},
  isGoogleDriveConnected: () => true,
}))

vi.mock('./drive/api', () => ({
  DriveError: class extends Error {
    constructor(
      readonly status: number,
      message: string,
    ) {
      super(message)
    }
  },
  isDriveFileReadOnly: (file: {
    capabilities?: { canEdit?: boolean; canModifyContent?: boolean }
  }) =>
    Boolean(
      file.capabilities &&
      (file.capabilities.canEdit === false ||
        file.capabilities.canModifyContent === false),
    ),
  getFileMetadata: vi.fn(),
  listConceptFiles: vi.fn(),
  readConceptFile: vi.fn(),
  trashConceptFile: vi.fn(),
  updateConceptFile: vi.fn(),
}))

vi.mock('./concept-file', async (importOriginal) => {
  const original = await importOriginal<typeof conceptFileModule>()
  return { ...original, downloadConcept: vi.fn(async () => {}) }
})

function legacyBytes(name: string, doc: Doc) {
  return new Uint8Array(new TextEncoder().encode(serializeConcept(name, doc)))
}

let info: DocumentInfo
let remote: Doc
let docs: Array<Doc>
let sessions: Array<DocumentPersistence>

beforeEach(() => {
  vi.clearAllMocks()
  auth.getAccountId.mockReturnValue('account')
  vi.stubGlobal('indexedDB', new IDBFactory())
  docs = []
  sessions = []
  const fileId = crypto.randomUUID()
  info = {
    id: `G${fileId}`,
    name: 'Drive document',
    updatedAt: 1,
    drive: { fileId, offlineAvailable: false },
  }
  remote = new Doc()
  docs.push(remote)
  initializeDocument(remote)
  remote.getMap('metadata').set('name', info.name)
  const version = {
    etag: '"remote-version"',
    file: {
      id: fileId,
      name: `${info.name}.concept`,
      mimeType: 'application/vnd.concept+json',
      modifiedTime: '2026-11-03T12:00:00.000Z',
      version: '3',
    },
  }
  vi.mocked(getFileMetadata).mockResolvedValue(version)
  vi.mocked(readConceptFile).mockImplementation(async () => ({
    ...version,
    content: legacyBytes(info.name, remote),
  }))
  vi.mocked(listConceptFiles).mockResolvedValue([version.file])
  vi.mocked(updateConceptFile).mockResolvedValue({
    ...version,
    etag: '"saved-version"',
  })
  vi.mocked(trashConceptFile).mockResolvedValue(undefined)
})

afterEach(async () => {
  for (const session of sessions.reverse()) await session.destroy()
  for (const doc of docs) doc.destroy()
  expect(documentSessions.has(info.id)).toBe(false)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function open(doc = new Doc()) {
  docs.push(doc)
  const session = documentStorage.open(info.id, doc)
  sessions.push(session)
  return { doc, session }
}

async function cache(drive = info.drive!) {
  await localDocumentStorage.put({
    ...info,
    drive: {
      ...drive,
      savedRevision:
        drive.savedRevision ??
        (await snapshotRevision(await captureSnapshot(info.name, remote))),
    },
  })
  const cached = new Doc()
  docs.push(cached)
  const persistence = localDocumentStorage.open(info.id, cached)
  try {
    await persistence.whenSynced
    applyUpdate(cached, encodeStateAsUpdate(remote))
    await persistence.flush?.()
  } finally {
    await persistence.destroy()
  }
}

it('registers a directly opened Drive identity without generating a local ID', async () => {
  const registered = await documentStorage.get(info.id)
  expect(getFileMetadata).toHaveBeenCalledWith(
    info.drive!.fileId,
    undefined,
    undefined,
  )
  expect(registered).toMatchObject({
    id: info.id,
    name: info.name,
    drive: { fileId: info.drive!.fileId, offlineAvailable: false },
  })
  expect(await localDocumentStorage.get(info.id)).toEqual(registered)
  expect(await localDocumentStorage.list()).toHaveLength(1)
  expect(readConceptFile).not.toHaveBeenCalled()
})

it('recovers a staged Drive file on direct open without a listing', async () => {
  await localDocumentStorage.put({ ...info, importing: true })
  expect(await documentStorage.list()).toEqual([])
  const recovered = await documentStorage.get(info.id, 'picker-key')
  expect(getFileMetadata).toHaveBeenCalledWith(
    info.drive!.fileId,
    undefined,
    'picker-key',
  )
  expect(recovered?.importing).toBeUndefined()
  expect(recovered?.drive?.resourceKey).toBe('picker-key')
  const { doc, session } = open()
  await session.whenSynced
  expect(encodeStateAsUpdate(doc)).toEqual(encodeStateAsUpdate(remote))
  expect(await documentStorage.list()).toEqual([
    expect.objectContaining({ id: info.id }),
  ])
  expect(listConceptFiles).not.toHaveBeenCalled()
})

it('opens the remote Yjs content before initialization can add another paragraph', async () => {
  const { doc, session } = open()
  await session.whenSynced
  expect(doc.get('root', XmlText).length).toBe(1)
  initializeDocument(doc)
  expect(doc.get('root', XmlText).length).toBe(1)
  expect(encodeStateAsUpdate(doc)).toEqual(encodeStateAsUpdate(remote))
  expect(documentSessions.get(info.id)?.doc).toBe(doc)
  expect(getSaveStatus(info.id).phase).toBe('synced')
})

it('merges active renames into Yjs and persists dirty metadata without waiting for upload', async () => {
  const { doc, session } = open()
  await session.whenSynced
  await documentStorage.rename(info.id, '  Renamed in browser  ')
  expect(doc.getMap('metadata').get('name')).toBe('Renamed in browser')
  await vi.waitFor(async () => {
    expect(await localDocumentStorage.get(info.id)).toMatchObject({
      name: 'Renamed in browser',
      drive: { dirty: true },
    })
  })
  expect(updateConceptFile).not.toHaveBeenCalled()
  expect(getSaveStatus(info.id).phase).toBe('pending')
})

it('waits for the account check before reopening a cached Drive file on reload', async () => {
  await cache({ ...info.drive!, accountId: 'account' })
  auth.getAccountId.mockReturnValue(undefined)
  const ready = Promise.withResolvers<void>()
  auth.prepare.mockImplementationOnce(async () => {
    await ready.promise
    auth.getAccountId.mockReturnValue('account')
  })
  const { session } = open()
  await vi.waitFor(() => expect(auth.prepare).toHaveBeenCalledOnce())
  expect(readConceptFile).not.toHaveBeenCalled()
  expect(getSaveStatus(info.id).phase).toBe('loading')
  ready.resolve()
  await session.whenSynced
  expect(getSaveStatus(info.id).phase).toBe('synced')
})

it('does not open a pinned recovery copy if reload restores another account', async () => {
  await cache({ ...info.drive!, accountId: 'account', offlineAvailable: true })
  auth.getAccountId.mockReturnValue(undefined)
  auth.prepare.mockImplementationOnce(async () => {
    auth.getAccountId.mockReturnValue('other')
  })
  const { session } = open()
  await expect(session.whenSynced).rejects.toThrow(
    'original Google Drive account',
  )
  expect(readConceptFile).not.toHaveBeenCalled()
  expect(documentSessions.has(info.id)).toBe(false)
})

it('allows explicitly offline-available cached content to open after authentication expires', async () => {
  await cache({ ...info.drive!, offlineAvailable: true })
  vi.mocked(readConceptFile).mockRejectedValue(
    new auth.AuthRequired('Reconnect'),
  )
  const { doc, session } = open()
  await session.whenSynced
  expect(encodeStateAsUpdate(doc)).toEqual(encodeStateAsUpdate(remote))
  expect(documentSessions.has(info.id)).toBe(true)
  expect(getSaveStatus(info.id).phase).toBe('auth-required')
})

it('rejects opening clean cached content without a connection when offline availability is off', async () => {
  await cache()
  vi.mocked(readConceptFile).mockRejectedValue(
    new auth.AuthRequired('Reconnect'),
  )
  const { session } = open()
  await expect(session.whenSynced).rejects.toThrow('Reconnect')
  expect(documentSessions.has(info.id)).toBe(false)
  expect(getSaveStatus(info.id).phase).toBe('auth-required')
})

it.each([false, true])(
  'rejects an observed empty Yjs root without cached content (offline availability: %s)',
  async (offlineAvailable) => {
    await localDocumentStorage.put({
      ...info,
      drive: { ...info.drive!, offlineAvailable },
    })
    const observed = new Doc()
    const root = observed.get('root', XmlText)
    expect(encodeStateAsUpdate(observed).byteLength).toBe(2)
    vi.mocked(readConceptFile).mockRejectedValue(
      new auth.AuthRequired('Reconnect'),
    )
    const { session } = open(observed)
    await expect(session.whenSynced).rejects.toThrow('Reconnect')
    expect(root.length).toBe(0)
    expect(encodeStateAsUpdate(observed).byteLength).toBe(2)
    expect((await localDocumentStorage.get(info.id))?.drive?.dirty).not.toBe(
      true,
    )
    expect(documentSessions.has(info.id)).toBe(false)
  },
)

it('retains unsynced cached edits even when offline availability is off', async () => {
  remote.getMap('settings').set('unsynced-local-edit', 'keep me')
  await cache({ ...info.drive!, dirty: true })
  vi.mocked(readConceptFile).mockRejectedValue(
    new auth.AuthRequired('Reconnect'),
  )
  const { doc, session } = open()
  await session.whenSynced
  expect(doc.getMap('settings').get('unsynced-local-edit')).toBe('keep me')
  await session.destroy()
  sessions = sessions.filter((current) => current !== session)
  expect(await localDocumentStorage.get(info.id)).toMatchObject({
    drive: { dirty: true, offlineAvailable: false },
  })
  const restored = new Doc()
  docs.push(restored)
  const persistence = localDocumentStorage.open(info.id, restored)
  try {
    await persistence.whenSynced
    expect(restored.getMap('settings').get('unsynced-local-edit')).toBe(
      'keep me',
    )
  } finally {
    await persistence.destroy()
  }
})

it('recovers cached changes that persisted before the dirty metadata flag', async () => {
  const savedRevision = await snapshotRevision(
    await captureSnapshot(info.name, remote),
  )
  remote.getMap('settings').set('unmarked-local-edit', 'recover me')
  await cache({ ...info.drive!, dirty: false, savedRevision })
  vi.mocked(readConceptFile).mockRejectedValue(
    new auth.AuthRequired('Reconnect'),
  )
  const { doc, session } = open()
  await session.whenSynced
  expect(doc.getMap('settings').get('unmarked-local-edit')).toBe('recover me')
  expect(await localDocumentStorage.get(info.id)).toMatchObject({
    drive: { dirty: true, offlineAvailable: false, savedRevision },
  })
})

function allowEvictionLock(available = true) {
  vi.stubGlobal('navigator', {
    onLine: true,
    locks: {
      request: vi.fn(
        async (
          _name: string,
          options: { mode?: string } | (() => Promise<unknown>),
          task?: (lock: object | null) => Promise<unknown>,
        ) =>
          typeof options === 'function'
            ? options()
            : task!(available || options.mode === 'shared' ? {} : null),
      ),
    },
  })
}

it('evicts clean non-offline content only when it matches the acknowledged checkpoint', async () => {
  await cache()
  allowEvictionLock()
  await localDocumentStorage.clearContent(info.id)
  expect(
    (await indexedDB.databases()).map((database) => database.name),
  ).not.toContain(`concept-document:${info.id}`)
  expect(await localDocumentStorage.get(info.id)).toMatchObject({
    id: info.id,
    drive: { offlineAvailable: false },
  })
})

async function cacheUnacknowledgedEdit() {
  const savedRevision = await snapshotRevision(
    await captureSnapshot(info.name, remote),
  )
  remote.getMap('settings').set('unmarked-local-edit', true)
  await cache({ ...info.drive!, dirty: false, savedRevision })
  return savedRevision
}

it('preserves and marks recoverable content when eviction finds an unacknowledged checkpoint', async () => {
  const savedRevision = await cacheUnacknowledgedEdit()
  allowEvictionLock()
  await localDocumentStorage.clearContent(info.id)
  expect(
    (await indexedDB.databases()).map((database) => database.name),
  ).toContain(`concept-document:${info.id}`)
  expect(await localDocumentStorage.get(info.id)).toMatchObject({
    drive: { dirty: true, offlineAvailable: false, savedRevision },
  })
})

it('recovers unacknowledged edits and their account on disconnect even if dirty is false', async () => {
  const savedRevision = await cacheUnacknowledgedEdit()
  allowEvictionLock()
  await disconnectDriveDocuments()
  expect(await localDocumentStorage.get(info.id)).toMatchObject({
    drive: { dirty: true, savedRevision, accountId: 'account' },
  })
  const doc = new Doc()
  docs.push(doc)
  const session = localDocumentStorage.open(info.id, doc)
  sessions.push(session)
  await session.whenSynced
  expect(doc.getMap('settings').get('unmarked-local-edit')).toBe(true)
  expect(trashConceptFile).not.toHaveBeenCalled()
})

it('leaves an evicted checkpoint clean and removes its registration on disconnect', async () => {
  await cache()
  allowEvictionLock()
  await localDocumentStorage.clearContent(info.id)
  await localDocumentStorage.clearContent(info.id)
  expect((await localDocumentStorage.get(info.id))?.drive?.dirty).toBeFalsy()
  await disconnectDriveDocuments()
  expect(await localDocumentStorage.get(info.id)).toBeUndefined()
})

it('removes never-opened and legacy Drive listings without touching local documents', async () => {
  await refreshDriveDocuments()
  await localDocumentStorage.put({
    ...info,
    id: 'Glegacy',
    drive: { fileId: 'legacy', offlineAvailable: false },
  })
  const local = await localDocumentStorage.create()
  allowEvictionLock()
  await disconnectDriveDocuments()
  expect(await localDocumentStorage.list()).toEqual([local])
  expect(readConceptFile).not.toHaveBeenCalled()
})

it.each([true, false])(
  'releases this tab’s current clean Drive editor before disconnect cleanup (pinned: %s)',
  async (offlineAvailable) => {
    await cache({ ...info.drive!, offlineAvailable })
    allowEvictionLock()
    const { session } = open()
    await session.whenSynced
    expect(documentSessions.has(info.id)).toBe(true)
    await disconnectDriveDocuments()
    expect(documentSessions.has(info.id)).toBe(false)
    expect(await localDocumentStorage.get(info.id)).toBeUndefined()
    expect(await indexedDB.databases()).not.toContainEqual(
      expect.objectContaining({ name: `concept-document:${info.id}` }),
    )
  },
)

it('keeps edits made in this tab’s editor during sign-out after closing it', async () => {
  await cache()
  allowEvictionLock()
  const { doc, session } = open()
  await session.whenSynced
  auth.disconnect.mockImplementationOnce(async () => {
    doc.getMap('settings').set('editing', 'during sign-out')
  })
  await disconnectDriveDocuments()
  expect(documentSessions.has(info.id)).toBe(false)
  expect(await localDocumentStorage.get(info.id)).toMatchObject({
    drive: { dirty: true, accountId: 'account' },
  })
  const recovered = new Doc()
  docs.push(recovered)
  const reopened = localDocumentStorage.open(info.id, recovered)
  sessions.push(reopened)
  await reopened.whenSynced
  expect(recovered.getMap('settings').get('editing')).toBe('during sign-out')
})

it('awaits a closing local session without flushing its closed asset repository', async () => {
  await cache()
  allowEvictionLock()
  const doc = new Doc()
  docs.push(doc)
  const session = localDocumentStorage.open(info.id, doc)
  sessions.push(session)
  await session.whenSynced
  const flush = vi.spyOn(session, 'flush')
  const closing = session.destroy()
  await localDocumentStorage.flushDriveDocument(info.id, 'account')
  expect(flush).not.toHaveBeenCalled()
  await closing
  await disconnectDriveDocuments()
  expect(await localDocumentStorage.get(info.id)).toBeUndefined()
})

it('tags a failed cleanup for recovery and continues with the remaining files', async () => {
  await cache()
  const blocked = {
    ...info,
    id: 'Gblocked',
    updatedAt: 2,
    drive: { fileId: 'blocked', offlineAvailable: false },
  }
  await localDocumentStorage.put(blocked)
  allowEvictionLock()
  const clear = vi
    .spyOn(localDocumentStorage, 'clearDriveCopy')
    .mockRejectedValueOnce(new Error('Blocked'))
  await expect(disconnectDriveDocuments()).resolves.toEqual({
    cleanupFailed: true,
  })
  expect(clear).toHaveBeenNthCalledWith(1, blocked.id, 'account')
  expect(await localDocumentStorage.get(blocked.id)).toMatchObject({
    drive: { dirty: true, accountId: 'account' },
  })
  expect(await localDocumentStorage.get(info.id)).toBeUndefined()
})

it('uses the library name for a blank embedded name when verifying a checkpoint', async () => {
  remote.getMap('metadata').set('name', '   ')
  await cache()
  allowEvictionLock()
  await disconnectDriveDocuments()
  expect(await localDocumentStorage.get(info.id)).toBeUndefined()
})

it('flushes the active editor before sign-out and preserves an edit made during disconnect', async () => {
  await cache()
  allowEvictionLock()
  const doc = new Doc()
  docs.push(doc)
  const session = localDocumentStorage.open(info.id, doc)
  sessions.push(session)
  await session.whenSynced
  const flush = vi.spyOn(session, 'flush')
  auth.disconnect.mockImplementationOnce(async () => {
    expect(flush).toHaveBeenCalledOnce()
    doc.getMap('settings').set('editing', 'during sign-out')
  })
  await disconnectDriveDocuments()
  expect((await localDocumentStorage.get(info.id))?.drive?.dirty).toBe(true)
  await session.flush?.()
  expect(doc.getMap('settings').get('editing')).toBe('during sign-out')
})

it('leaves a new editor opened during sign-out intact', async () => {
  await cache()
  allowEvictionLock()
  auth.disconnect.mockImplementationOnce(async () => {
    const { session } = open()
    await session.whenSynced
  })
  await disconnectDriveDocuments()
  expect(documentSessions.has(info.id)).toBe(true)
  expect(await localDocumentStorage.get(info.id)).toMatchObject({
    drive: { dirty: true, accountId: 'account' },
  })
})

it('keeps the checkpoint when another tab holds the content lock', async () => {
  await cache()
  allowEvictionLock(false)
  await disconnectDriveDocuments()
  expect(navigator.locks.request).toHaveBeenCalledWith(
    `concept-content:${info.id}`,
    { ifAvailable: true },
    expect.any(Function),
  )
  expect(await localDocumentStorage.get(info.id)).toMatchObject({
    drive: { dirty: true, accountId: 'account' },
  })
  expect(await indexedDB.databases()).toContainEqual(
    expect.objectContaining({ name: `concept-document:${info.id}` }),
  )
})

it('leaves the editor connected for recovery if flushing fails', async () => {
  await cache()
  allowEvictionLock()
  const doc = new Doc()
  docs.push(doc)
  const session = localDocumentStorage.open(info.id, doc)
  sessions.push(session)
  await session.whenSynced
  vi.spyOn(session, 'flush').mockRejectedValueOnce(new Error('Disk full'))
  await expect(disconnectDriveDocuments()).rejects.toThrow('Keep this tab open')
  expect(auth.disconnect).not.toHaveBeenCalled()
  expect(await localDocumentStorage.get(info.id)).toMatchObject({
    drive: { dirty: true, accountId: 'account' },
  })
  await session.flush?.()
})

it('removes a verified clean pinned copy, including assets, without touching Drive', async () => {
  vi.stubGlobal('Blob', NodeBlob)
  const assets = openAssetRepository(info.id)
  const blob = new Blob(['saved bytes'])
  const descriptor = await assets.put(blob)
  assets.close()
  const snapshot = await captureSnapshot(info.name, remote)
  const savedRevision = await snapshotRevision({
    ...snapshot,
    assets: [{ descriptor }],
  })
  await cache({
    ...info.drive!,
    offlineAvailable: true,
    dirty: false,
    savedRevision,
  })
  allowEvictionLock()
  await disconnectDriveDocuments()
  expect(await localDocumentStorage.get(info.id)).toBeUndefined()
  expect(await indexedDB.databases()).not.toContainEqual(
    expect.objectContaining({ name: `concept-document:${info.id}` }),
  )
  const reopened = openAssetRepository(info.id)
  expect(await reopened.list()).toEqual([])
  reopened.close()
  expect(trashConceptFile).not.toHaveBeenCalled()
})

it('removes clean pinned metadata when the database is absent', async () => {
  await localDocumentStorage.put({
    ...info,
    drive: { ...info.drive!, offlineAvailable: true },
  })
  allowEvictionLock()
  await disconnectDriveDocuments()
  expect(await localDocumentStorage.get(info.id)).toBeUndefined()
})

it('retains a corrupt update log without opening a writable Yjs session', async () => {
  await cache()
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.open(`concept-document:${info.id}`)
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      const transaction = db.transaction('updates', 'readwrite')
      transaction.objectStore('updates').add(new Uint8Array([255]))
      transaction.oncomplete = () => resolve()
      transaction.onabort = () => reject(transaction.error)
      db.close()
    }
  })
  allowEvictionLock()
  await disconnectDriveDocuments()
  expect(await localDocumentStorage.get(info.id)).toMatchObject({
    drive: { dirty: true, accountId: 'account' },
  })
  expect(await indexedDB.databases()).toContainEqual(
    expect.objectContaining({ name: `concept-document:${info.id}` }),
  )
})

it('preserves the copy when Web Locks are unavailable', async () => {
  await cache()
  vi.stubGlobal('navigator', { onLine: true })
  await disconnectDriveDocuments()
  expect(await localDocumentStorage.get(info.id)).toMatchObject({
    drive: { dirty: true, accountId: 'account' },
  })
})

it('does not overwrite, open or purge another account’s recovery copy', async () => {
  await cache({ ...info.drive!, dirty: true, accountId: 'other' })
  const before = await localDocumentStorage.get(info.id)
  allowEvictionLock()
  await refreshDriveDocuments()
  await expect(documentStorage.get(info.id)).rejects.toThrow(
    'original Google Drive account',
  )
  await disconnectDriveDocuments()
  expect(await localDocumentStorage.get(info.id)).toEqual(before)
})

it('opens a recovered Drive copy with its pending rename and cached edits intact', async () => {
  await cache()
  const cached = new Doc()
  docs.push(cached)
  const persistence = localDocumentStorage.open(info.id, cached)
  try {
    await persistence.whenSynced
    cached.getMap('settings').set('local-edit', 'keep me')
    cached.getMap('metadata').set('name', 'Pending rename')
    await persistence.flush?.()
  } finally {
    await persistence.destroy()
  }
  await localDocumentStorage.patch(info.id, (current) => ({
    ...current,
    importing: true,
    name: 'Pending rename',
    drive: {
      ...current.drive!,
      dirty: true,
      remoteFilename: info.name + '.concept',
    },
  }))
  remote.getMap('settings').set('remote-edit', 'from Drive')
  await refreshDriveDocuments()
  expect(await documentStorage.list()).toEqual([
    expect.objectContaining({
      id: info.id,
      name: 'Pending rename',
      drive: expect.objectContaining({ dirty: true }),
    }),
  ])
  const { doc, session } = open()
  await session.whenSynced
  expect(doc.getMap('settings').get('local-edit')).toBe('keep me')
  expect(doc.getMap('settings').get('remote-edit')).toBe('from Drive')
  expect(doc.getMap('metadata').get('name')).toBe('Pending rename')
})

it('refreshes Drive metadata without replacing a locally pending rename', async () => {
  await localDocumentStorage.put({
    ...info,
    name: 'Pending rename',
    drive: { ...info.drive!, dirty: true, offlineAvailable: true },
  })
  await refreshDriveDocuments()
  expect(await localDocumentStorage.get(info.id)).toMatchObject({
    name: 'Pending rename',
    updatedAt: info.updatedAt,
    drive: { dirty: true, offlineAvailable: true },
  })
  expect(await localDocumentStorage.list()).toHaveLength(1)
})

function driveFiles(
  count: number,
  modifiedTime = '2026-11-03T12:00:00.000Z',
): Array<DriveFile> {
  return Array.from({ length: count }, (_, index) => ({
    id: `file-${index}`,
    name: `Doc ${index}.concept`,
    mimeType: 'application/vnd.concept+json',
    modifiedTime,
    version: `${index + 1}`,
  }))
}

function spyLibraryWrites() {
  const putSpy = vi.spyOn(IDBObjectStore.prototype, 'put')
  const transactionSpy = vi.spyOn(IDBDatabase.prototype, 'transaction')
  return {
    documentPuts: () =>
      (putSpy.mock.contexts as Array<{ name: string }>).filter(
        (context) => context.name === 'documents',
      ).length,
    readwriteTransactions: () =>
      transactionSpy.mock.calls.filter(
        (args) => args[0] === 'documents' && args[1] === 'readwrite',
      ).length,
    clear: () => {
      putSpy.mockClear()
      transactionSpy.mockClear()
    },
    restore: () => {
      putSpy.mockRestore()
      transactionSpy.mockRestore()
    },
  }
}

it('batches a multi-file Drive refresh into one transaction and notification, then skips an unchanged second refresh', async () => {
  vi.mocked(listConceptFiles).mockResolvedValue(driveFiles(25))
  const writes = spyLibraryWrites()
  const listener = vi.fn<(change: DocumentChange) => void>()
  const unsubscribe = localDocumentStorage.subscribe(listener)
  try {
    await refreshDriveDocuments()
    expect(writes.documentPuts()).toBe(25)
    expect(writes.readwriteTransactions()).toBe(1)
    expect(listener).toHaveBeenCalledTimes(1)
    expect(listener).toHaveBeenCalledWith({
      type: 'batch',
      changes: driveFiles(25).map((file) => ({
        type: 'upsert',
        document: expect.objectContaining({ id: `G${file.id}` }),
      })),
    })
    expect(await localDocumentStorage.list()).toHaveLength(25)

    writes.clear()
    listener.mockClear()
    await refreshDriveDocuments()
    expect(writes.documentPuts()).toBe(0)
    expect(writes.readwriteTransactions()).toBe(1)
    expect(listener).not.toHaveBeenCalled()
    expect(await localDocumentStorage.list()).toHaveLength(25)
  } finally {
    unsubscribe()
    writes.restore()
  }
})

it('commits only the changed records of a refresh in one batched transaction and notification', async () => {
  const files = driveFiles(3)
  vi.mocked(listConceptFiles).mockResolvedValue(files)
  await refreshDriveDocuments()
  const writes = spyLibraryWrites()
  const listener = vi.fn<(change: DocumentChange) => void>()
  const unsubscribe = localDocumentStorage.subscribe(listener)
  try {
    vi.mocked(listConceptFiles).mockResolvedValue([
      files[0],
      {
        ...files[1],
        name: 'Renamed remote.concept',
        modifiedTime: '2026-11-04T12:00:00.000Z',
      },
      { ...files[2], modifiedTime: '2026-11-05T12:00:00.000Z' },
    ])
    await refreshDriveDocuments()
    expect(writes.documentPuts()).toBe(2)
    expect(writes.readwriteTransactions()).toBe(1)
    expect(listener).toHaveBeenCalledTimes(1)
    const change = listener.mock.calls[0][0]
    expect(change).toEqual({
      type: 'batch',
      changes: [
        {
          type: 'upsert',
          document: expect.objectContaining({ id: 'Gfile-1' }),
        },
        {
          type: 'upsert',
          document: expect.objectContaining({ id: 'Gfile-2' }),
        },
      ],
    })
    expect(await localDocumentStorage.get('Gfile-1')).toMatchObject({
      name: 'Renamed remote',
      updatedAt: Date.parse('2026-11-04T12:00:00.000Z'),
    })
    expect(await localDocumentStorage.get('Gfile-0')).toMatchObject({
      name: 'Doc 0',
      updatedAt: Date.parse('2026-11-03T12:00:00.000Z'),
    })
  } finally {
    unsubscribe()
    writes.restore()
  }
})

it('preserves a pending local rename across refreshes without rewriting the unchanged record', async () => {
  await localDocumentStorage.put({
    ...info,
    name: 'Pending rename',
    drive: { ...info.drive!, dirty: true, offlineAvailable: true },
  })
  await refreshDriveDocuments()
  const writes = spyLibraryWrites()
  const listener = vi.fn<(change: DocumentChange) => void>()
  const unsubscribe = localDocumentStorage.subscribe(listener)
  try {
    await refreshDriveDocuments()
    expect(writes.documentPuts()).toBe(0)
    expect(listener).not.toHaveBeenCalled()
    expect(await localDocumentStorage.get(info.id)).toMatchObject({
      name: 'Pending rename',
      updatedAt: info.updatedAt,
      drive: { dirty: true, offlineAvailable: true },
    })
  } finally {
    unsubscribe()
    writes.restore()
  }
})

it('skips files with an in-progress copy lock and batches the rest under their locks', async () => {
  const held = new Set<string>()
  vi.stubGlobal('navigator', {
    onLine: true,
    locks: {
      request: async (
        name: string,
        optionsOrTask:
          | { ifAvailable?: boolean }
          | ((lock: object | null) => Promise<unknown>),
        task?: (lock: object | null) => Promise<unknown>,
      ) => {
        const options: { ifAvailable?: boolean } =
          typeof optionsOrTask === 'function' ? {} : optionsOrTask
        const callback =
          typeof optionsOrTask === 'function' ? optionsOrTask : task!
        if (held.has(name)) {
          if (options.ifAvailable) return callback(null)
          throw new Error(`Unexpected queued lock request: ${name}`)
        }
        held.add(name)
        try {
          return await callback({})
        } finally {
          held.delete(name)
        }
      },
    },
  })
  const file = {
    id: info.drive!.fileId,
    name: `${info.name}.concept`,
    mimeType: 'application/vnd.concept+json',
    modifiedTime: '2026-11-03T12:00:00.000Z',
    version: '3',
  }
  const other = {
    id: 'other-file',
    name: 'Other.concept',
    mimeType: 'application/vnd.concept+json',
    modifiedTime: '2026-11-03T12:00:00.000Z',
    version: '1',
  }
  vi.mocked(listConceptFiles).mockResolvedValue([file, other])
  await localDocumentStorage.put({ ...info, importing: true })

  const copyGate = Promise.withResolvers<void>()
  const copying = withDriveCopyLock(info.id, () => copyGate.promise)
  try {
    await refreshDriveDocuments()
    expect((await localDocumentStorage.get(info.id))?.importing).toBe(true)
    expect(await localDocumentStorage.get('Gother-file')).toMatchObject({
      name: 'Other',
    })
    expect(await localDocumentStorage.list()).toEqual([
      expect.objectContaining({ id: 'Gother-file' }),
    ])
  } finally {
    copyGate.resolve()
    await copying
  }
  await refreshDriveDocuments()
  expect((await localDocumentStorage.get(info.id))?.importing).toBeUndefined()
  expect(await localDocumentStorage.list()).toHaveLength(2)
})

it('trashes a Drive document before removing its local registration', async () => {
  await localDocumentStorage.put(info)
  await documentStorage.delete(info.id)
  expect(trashConceptFile).toHaveBeenCalledWith(info.drive!.fileId, undefined)
  expect(await localDocumentStorage.get(info.id)).toBeUndefined()
})

it('cancels an in-flight startup download when the document closes', async () => {
  let entered!: (signal: AbortSignal) => void
  const downloadStarted = new Promise<AbortSignal>((resolve) => {
    entered = resolve
  })
  vi.mocked(readConceptFile).mockImplementationOnce((_id, signal) => {
    if (!signal) throw new Error('Missing download cancellation signal')
    entered(signal)
    return new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), {
        once: true,
      })
    })
  })
  const { session } = open()
  const startup = session.whenSynced.then(
    () => 'resolved',
    () => 'rejected',
  )
  const signal = await downloadStarted
  expect(signal.aborted).toBe(false)
  await session.destroy()
  expect(signal.aborted).toBe(true)
  await expect(startup).resolves.toBe('rejected')
  expect(documentSessions.has(info.id)).toBe(false)
  expect(updateConceptFile).not.toHaveBeenCalled()
})

it('marks directly opened view-only Drive files as readOnly and preserves it in storage', async () => {
  vi.mocked(getFileMetadata).mockResolvedValueOnce({
    etag: '"ro-version"',
    file: {
      id: info.drive!.fileId,
      name: `${info.name}.concept`,
      mimeType: 'application/vnd.concept+json',
      modifiedTime: '2026-11-03T12:00:00.000Z',
      version: '4',
      capabilities: { canEdit: false, canModifyContent: false },
    },
  })
  const registered = await documentStorage.get(info.id)
  expect(registered).toMatchObject({
    id: info.id,
    readOnly: true,
    drive: { fileId: info.drive!.fileId, readOnly: true },
  })
})

it('rejects renaming read-only documents and preserves existing name', async () => {
  await localDocumentStorage.put({
    ...info,
    readOnly: true,
    drive: { ...info.drive!, readOnly: true },
  })
  await expect(documentStorage.rename(info.id, 'New Name')).rejects.toThrow(
    'This document is view-only and cannot be renamed.',
  )
  expect(updateConceptFile).not.toHaveBeenCalled()
  const stored = await localDocumentStorage.get(info.id)
  expect(stored?.name).toBe(info.name)
})

it('deletes local registration without trashing remote file when document is read-only', async () => {
  await localDocumentStorage.put({
    ...info,
    readOnly: true,
    drive: { ...info.drive!, readOnly: true },
  })
  await documentStorage.delete(info.id)
  expect(trashConceptFile).not.toHaveBeenCalled()
  expect(await localDocumentStorage.get(info.id)).toBeUndefined()
})

it('deletes a local-only document without trashing anything in Drive', async () => {
  const local = await localDocumentStorage.create()
  await documentStorage.delete(local.id)
  expect(trashConceptFile).not.toHaveBeenCalled()
  expect(await localDocumentStorage.get(local.id)).toBeUndefined()
})

it('downloads a recovery copy that includes unpublished local changes', async () => {
  const savedRevision = await snapshotRevision(
    await captureSnapshot(info.name, remote),
  )
  await cache({ ...info.drive!, dirty: true, savedRevision })
  const editor = new Doc()
  docs.push(editor)
  const persistence = localDocumentStorage.open(info.id, editor)
  try {
    await persistence.whenSynced
    editor.getMap('settings').set('unsynced-edit', 'recovery copy')
    await persistence.flush?.()
  } finally {
    await persistence.destroy()
  }
  let captured: unknown
  vi.mocked(downloadConcept).mockImplementationOnce(async (_name, doc) => {
    captured = doc.getMap('settings').get('unsynced-edit')
  })
  await downloadDocumentRecoveryCopy(info.id)
  expect(vi.mocked(downloadConcept).mock.calls[0]?.[0]).toBe(info.name)
  expect(captured).toBe('recovery copy')
  expect(await localDocumentStorage.get(info.id)).toMatchObject({
    drive: { dirty: true },
  })
  expect(trashConceptFile).not.toHaveBeenCalled()
})

it('rejects a recovery copy for a missing document without downloading', async () => {
  await expect(downloadDocumentRecoveryCopy('missing')).rejects.toThrow(
    'Document not found',
  )
  expect(downloadConcept).not.toHaveBeenCalled()
})

it('downloads a recovery copy from the active editor session with unflushed edits', async () => {
  await cache()
  const { doc, session } = open()
  await session.whenSynced
  doc.getMap('settings').set('live-edit', 'unflushed')
  const active = documentSessions.get(info.id)
  expect(active).toBeDefined()
  const recover = vi.spyOn(active!, 'recoverAssets')
  let capturedDoc: unknown
  let capturedEdit: unknown
  vi.mocked(downloadConcept).mockImplementationOnce(async (_name, target) => {
    capturedDoc = target
    capturedEdit = target.getMap('settings').get('live-edit')
  })
  await downloadDocumentRecoveryCopy(info.id)
  expect(recover).toHaveBeenCalledTimes(1)
  expect(capturedDoc).toBe(doc)
  expect(capturedEdit).toBe('unflushed')
  expect(vi.mocked(downloadConcept).mock.calls[0]?.[0]).toBe(info.name)
  expect(await localDocumentStorage.get(info.id)).toMatchObject({
    id: info.id,
  })
})

it('does not mark read-only documents dirty when clearing content for offline eviction', async () => {
  await localDocumentStorage.put({
    ...info,
    readOnly: true,
    drive: { ...info.drive!, readOnly: true, offlineAvailable: false },
  })
  await localDocumentStorage.clearContent(info.id)
  const stored = await localDocumentStorage.get(info.id)
  expect(stored?.drive?.dirty).toBeFalsy()
})

it('preserves divergent read-only content instead of evicting unsynced edits', async () => {
  const savedRevision = await snapshotRevision(
    await captureSnapshot(info.name, remote),
  )
  remote.getMap('settings').set('unsynced-edit', 'recover me')
  await cache({ ...info.drive!, readOnly: true, dirty: false, savedRevision })
  allowEvictionLock()

  await localDocumentStorage.clearContent(info.id)

  expect(
    (await indexedDB.databases()).map((database) => database.name),
  ).toContain(`concept-document:${info.id}`)
  expect(await localDocumentStorage.get(info.id)).toMatchObject({
    drive: { readOnly: true, dirty: true, savedRevision },
  })
})

it('rejects a rename when opening the cached document reveals read-only access', async () => {
  await cache()
  vi.mocked(readConceptFile).mockResolvedValueOnce({
    etag: '"view-only"',
    file: {
      id: info.drive!.fileId,
      name: `${info.name}.concept`,
      mimeType: 'application/vnd.concept+json',
      capabilities: { canEdit: false },
    },
    content: legacyBytes(info.name, remote),
  })

  await expect(
    documentStorage.rename(info.id, 'Unauthorized rename'),
  ).rejects.toThrow('This document is view-only and cannot be renamed.')

  expect(updateConceptFile).not.toHaveBeenCalled()
  expect((await localDocumentStorage.get(info.id))?.name).toBe(info.name)
})

it('keeps a reopen queued behind cache eviction alive', async () => {
  await cache()
  let releaseEviction: () => void = () => {}
  const evictionLock = new Promise<void>((resolve) => {
    releaseEviction = resolve
  })
  vi.stubGlobal('navigator', {
    onLine: true,
    locks: {
      request: async (
        _name: string,
        optionsOrTask: { mode?: string } | (() => Promise<unknown>),
        task?: (lock: object) => Promise<unknown>,
      ) => {
        if (typeof optionsOrTask === 'function') return optionsOrTask()
        if (optionsOrTask.mode === 'shared') {
          await evictionLock
          return task!({})
        }
        try {
          return await task!({})
        } finally {
          releaseEviction()
        }
      },
    },
  })
  let reopening: ReturnType<typeof open> | undefined
  const get = localDocumentStorage.get.bind(localDocumentStorage)
  vi.spyOn(localDocumentStorage, 'get').mockImplementationOnce(async (id) => {
    const stored = await get(id)
    reopening = open()
    void reopening.session.whenSynced.catch(() => {})
    return stored
  })
  await localDocumentStorage.clearContent(info.id)
  expect(reopening).toBeDefined()
  await reopening!.session.whenSynced
  expect(encodeStateAsUpdate(reopening!.doc)).toEqual(
    encodeStateAsUpdate(remote),
  )
  expect(getFileMetadata).not.toHaveBeenCalled()
})

it('downloads and preserves an unopened Drive document for offline use', async () => {
  await setDocumentOfflineAvailable(info.id, true)
  expect(readConceptFile).toHaveBeenCalled()
  expect(await localDocumentStorage.get(info.id)).toMatchObject({
    drive: { offlineAvailable: true },
  })
  expect(documentSessions.has(info.id)).toBe(false)
  const cached = new Doc()
  docs.push(cached)
  const persistence = localDocumentStorage.open(info.id, cached)
  try {
    await persistence.whenSynced
    expect(cached.share.has('root')).toBe(true)
  } finally {
    await persistence.destroy()
  }
})

it('updates the active session without opening another document', async () => {
  const { session } = open()
  await session.whenSynced
  const active = documentSessions.get(info.id)!
  const change = vi.spyOn(active, 'setOfflineAvailable')
  await setDocumentOfflineAvailable(info.id, true)
  expect(change).toHaveBeenCalledWith(true)
  expect(documentSessions.get(info.id)).toBe(active)
})

it('disables offline availability without downloading an unopened document', async () => {
  await cache({ ...info.drive!, offlineAvailable: true })
  await setDocumentOfflineAvailable(info.id, false)
  expect(readConceptFile).not.toHaveBeenCalled()
  expect(await localDocumentStorage.get(info.id)).toMatchObject({
    drive: { offlineAvailable: false },
  })
})

it('keeps the editor session and status when offline preparation overlaps opening', async () => {
  const download = vi.mocked(readConceptFile).getMockImplementation()!
  let release!: () => void
  let started!: () => void
  const began = new Promise<void>((resolve) => {
    started = resolve
  })
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  vi.mocked(readConceptFile).mockImplementationOnce(async (...args) => {
    started()
    await held
    return download(...args)
  })
  const pinning = setDocumentOfflineAvailable(info.id, true)
  await began
  const { session } = open()
  await session.whenSynced
  const active = documentSessions.get(info.id)!
  const phase = getSaveStatus(info.id).phase
  release()
  await pinning
  expect(documentSessions.get(info.id)).toBe(active)
  expect(getSaveStatus(info.id).phase).toBe(phase)
  expect(await localDocumentStorage.get(info.id)).toMatchObject({
    drive: { offlineAvailable: true },
  })
})

it('awaits contentLock release on session destroy before invoking clearContent to prevent bouncing', async () => {
  await cache()
  let sharedHeld = 0
  let ifAvailableBounced = false
  vi.stubGlobal('navigator', {
    onLine: true,
    locks: {
      request: async (
        _name: string,
        optionsOrTask:
          { mode?: string; ifAvailable?: boolean } | (() => Promise<unknown>),
        task?: (lock: object | null) => Promise<unknown>,
      ) => {
        const callback =
          typeof optionsOrTask === 'function' ? optionsOrTask : task!
        const options = typeof optionsOrTask === 'function' ? {} : optionsOrTask
        if (options.mode === 'shared') {
          sharedHeld++
          try {
            return await callback({})
          } finally {
            sharedHeld--
          }
        }
        if (options.ifAvailable) {
          if (sharedHeld > 0) {
            ifAvailableBounced = true
            return callback(null)
          }
          return await callback({})
        }
        return await callback({})
      },
    },
  })

  const { session } = open()
  await session.whenSynced
  await session.destroy()
  expect(ifAvailableBounced).toBe(false)
  expect(
    (await indexedDB.databases()).map((database) => database.name),
  ).not.toContain(`concept-document:${info.id}`)
})
