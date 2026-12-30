import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { applyUpdate, Doc, encodeStateAsUpdate, XmlText } from 'yjs'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { documentSources } from './transfer'
import { documentStorage } from './document-storage'
import { localDocumentStorage } from './storage'
import { documentSessions, getSaveStatus } from './sync'
import { initializeDocument } from './initial-document'
import { serializeConcept } from './serialization'
import { storageLocations } from './storage-locations'
import type { DocumentInfo, DocumentPersistence } from './storage'
import { GoogleDriveAuthError, isGoogleDriveConnected } from './drive/auth'
import {
  getFileMetadata,
  readConceptFile,
  updateConceptFile,
} from './drive/api'

vi.mock('./drive/auth', () => {
  class AuthRequired extends Error {
    constructor(message = 'Reconnect Google Drive') {
      super(message)
      this.name = 'GoogleDriveAuthError'
    }
  }
  return {
    GoogleDriveAuthError: AuthRequired,
    isGoogleDriveAuthError: (error: unknown) => error instanceof AuthRequired,
    subscribeGoogleDriveAuth: () => () => {},
    isGoogleDriveConnected: vi.fn(() => true),
    getGoogleDriveAccountId: vi.fn(() => 'account'),
  }
})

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

let fileId: string
let id: string
let remote: Doc
let docs: Array<Doc>
let sessions: Array<DocumentPersistence>

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('indexedDB', new IDBFactory())
  vi.mocked(isGoogleDriveConnected).mockReturnValue(true)
  docs = []
  sessions = []
  fileId = crypto.randomUUID()
  id = `G${fileId}`
  remote = new Doc()
  docs.push(remote)
  initializeDocument(remote)
  remote.getMap('metadata').set('name', 'Drive document')
  const file = {
    id: fileId,
    name: 'Drive document.concept',
    mimeType: 'application/vnd.concept+zip',
    modifiedTime: '2026-11-03T12:00:00.000Z',
    size: '2048',
    version: '3',
  }
  vi.mocked(getFileMetadata).mockResolvedValue({
    etag: '"remote-version"',
    file,
  })
  vi.mocked(readConceptFile).mockImplementation(async () => ({
    etag: '"remote-version"',
    file,
    content: new Uint8Array(
      new TextEncoder().encode(serializeConcept('Drive document', remote)),
    ),
  }))
  vi.mocked(updateConceptFile).mockResolvedValue({
    etag: '"saved-version"',
    file: { ...file, version: '4' },
  })
})

afterEach(async () => {
  for (const session of sessions.reverse()) await session.destroy()
  for (const doc of docs) doc.destroy()
  expect(documentSessions.has(id)).toBe(false)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function librarySource() {
  const source = documentSources.find(
    (item) => item.id === storageLocations.local.id,
  )
  if (source?.kind !== 'library') throw new Error('Library source missing')
  return source
}

async function driveRecord(
  overrides: Partial<DocumentInfo> & {
    drive: NonNullable<DocumentInfo['drive']>
  },
) {
  const record: DocumentInfo = {
    id,
    name: 'Drive document',
    updatedAt: 1,
    ...overrides,
  }
  await localDocumentStorage.put(record)
  return record
}

async function preview(idToPreview = id) {
  const source = librarySource()
  const listed = await source.list()
  const record = listed.find((item) => item.id === idToPreview)!
  return { source, selected: await source.read(record) }
}

async function databaseNames() {
  const databases = await indexedDB.databases()
  return databases.map((database) => database.name)
}

it('previews an uncached Drive file from metadata only and leaves no local state when cancelled', async () => {
  await driveRecord({ drive: { fileId, offlineAvailable: false } })
  const open = vi.spyOn(localDocumentStorage, 'open')
  const { selected } = await preview()
  expect(open).not.toHaveBeenCalled()
  expect(readConceptFile).not.toHaveBeenCalled()
  expect(selected.existingId).toBe(id)
  expect(selected.origin).toBe('Google Drive')
  expect(selected.file.name).toBe('Drive document')
  expect(selected.filename).toBe('Drive document.concept')
  expect(selected.size).toBe(2048)

  // The preview is cancelled: no IndexedDB root, dirty flag or offline
  // fallback may exist for the Drive file.
  expect(await databaseNames()).not.toContain(`concept-document:${id}`)
  expect((await localDocumentStorage.get(id))?.drive?.dirty).not.toBe(true)

  // Startup later opens the existing id through the Drive-aware session,
  // downloads the real content and marks nothing as unsynced.
  const doc = new Doc()
  docs.push(doc)
  const session = documentStorage.open(id, doc)
  sessions.push(session)
  await session.whenSynced
  expect(doc.get('root', XmlText).length).toBe(1)
  expect(encodeStateAsUpdate(doc)).toEqual(encodeStateAsUpdate(remote))
  expect((await localDocumentStorage.get(id))?.drive?.dirty).not.toBe(true)
  expect(getSaveStatus(id).phase).toBe('synced')
  expect(updateConceptFile).not.toHaveBeenCalled()
})

it('leaves no blank offline fallback when the Drive download fails after a cancelled preview', async () => {
  await driveRecord({ drive: { fileId, offlineAvailable: false } })
  await preview()
  expect(await databaseNames()).not.toContain(`concept-document:${id}`)

  vi.mocked(readConceptFile).mockRejectedValue(
    new GoogleDriveAuthError('Reconnect'),
  )
  const doc = new Doc()
  docs.push(doc)
  const session = documentStorage.open(id, doc)
  sessions.push(session)
  await expect(session.whenSynced).rejects.toThrow('Reconnect')
  expect(doc.share.has('root')).toBe(false)
  expect(encodeStateAsUpdate(doc).byteLength).toBe(2)
  expect((await localDocumentStorage.get(id))?.drive?.dirty).not.toBe(true)
})

it('falls back to the stored record without contacting Drive while disconnected', async () => {
  const record = await driveRecord({
    name: 'Pending rename',
    drive: {
      fileId,
      offlineAvailable: false,
      dirty: true,
      remoteFilename: 'Remote Name.concept',
    },
  })
  vi.mocked(isGoogleDriveConnected).mockReturnValue(false)
  const open = vi.spyOn(localDocumentStorage, 'open')
  const { selected } = await preview()
  expect(getFileMetadata).not.toHaveBeenCalled()
  expect(open).not.toHaveBeenCalled()
  expect(selected.existingId).toBe(id)
  expect(selected.file.name).toBe('Pending rename')
  expect(selected.filename).toBe('Remote Name.concept')
  expect(selected.size).toBeUndefined()
  expect(await databaseNames()).not.toContain(`concept-document:${id}`)
  expect(await localDocumentStorage.get(id)).toEqual(record)
})

it('keeps a pending local rename when Drive metadata is available', async () => {
  await driveRecord({
    name: 'Pending rename',
    drive: { fileId, offlineAvailable: false, dirty: true },
  })
  const { selected } = await preview()
  expect(getFileMetadata).toHaveBeenCalledOnce()
  expect(selected.file.name).toBe('Pending rename')
  expect(selected.filename).toBe('Drive document.concept')
  expect(selected.size).toBe(2048)
})

it('threads the preview AbortSignal into the Drive metadata request', async () => {
  await driveRecord({ drive: { fileId, offlineAvailable: false } })
  vi.mocked(getFileMetadata).mockImplementation(
    (_fileId, signal) =>
      new Promise((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(signal.reason), {
          once: true,
        })
      }),
  )
  const source = librarySource()
  const listed = await source.list()
  const record = listed.find((item) => item.id === id)!
  const controller = new AbortController()
  const pending = source.read(record, controller.signal)
  controller.abort()
  await expect(pending).rejects.toThrow()
  expect(getFileMetadata).toHaveBeenCalledWith(
    fileId,
    controller.signal,
    undefined,
  )
})

it('still previews a local library document from its stored content', async () => {
  const info = await localDocumentStorage.create()
  const stored = new Doc()
  docs.push(stored)
  const persistence = localDocumentStorage.open(info.id, stored)
  try {
    await persistence.whenSynced
    initializeDocument(stored)
    stored.get('root', XmlText).insert(0, 'Local content')
    await persistence.flush?.()
  } finally {
    await persistence.destroy()
  }

  const { selected } = await preview(info.id)
  expect(selected.existingId).toBe(info.id)
  expect(selected.origin).toBe(storageLocations.local.label)
  const previewDoc = new Doc()
  docs.push(previewDoc)
  applyUpdate(previewDoc, selected.file.update)
  expect(previewDoc.get('root', XmlText).toString()).toBe('Local content')
})

it('does not persist a blank paragraph when previewing a never-opened local document', async () => {
  const info = await localDocumentStorage.create()
  const { selected } = await preview(info.id)
  expect(selected.existingId).toBe(info.id)
  expect(selected.file.update.byteLength).toBeGreaterThan(2)

  const stored = new Doc()
  docs.push(stored)
  const persistence = localDocumentStorage.open(info.id, stored)
  try {
    await persistence.whenSynced
    expect(stored.share.has('root')).toBe(false)
    expect(encodeStateAsUpdate(stored).byteLength).toBe(2)
  } finally {
    await persistence.destroy()
  }
})
