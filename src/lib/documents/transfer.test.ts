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
import type { DocumentPersistence } from './storage'
import {
  getFileMetadata,
  readConceptFile,
  updateConceptFile,
} from './drive/api'

vi.mock('./drive/auth', () => {
  class GoogleDriveAuthError extends Error {
    constructor(message = 'Reconnect Google Drive') {
      super(message)
      this.name = 'GoogleDriveAuthError'
    }
  }
  return {
    GoogleDriveAuthError,
    isGoogleDriveAuthError: (error: unknown) =>
      error instanceof GoogleDriveAuthError,
    subscribeGoogleDriveAuth: () => () => {},
    isGoogleDriveConnected: () => true,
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
  vi.unstubAllGlobals()
})

function librarySource() {
  const source = documentSources.find(
    (item) => item.id === storageLocations.local.id,
  )
  if (source?.kind !== 'library') throw new Error('Library source missing')
  return source
}

async function uncachedDriveRecord(name = 'Drive document') {
  await localDocumentStorage.put({
    id,
    name,
    updatedAt: 1,
    drive: { fileId, offlineAvailable: false },
  })
}

async function databaseNames() {
  const databases = await indexedDB.databases()
  return databases.map((database) => database.name)
}

it('previews an uncached Drive file from metadata only and leaves no local state when cancelled', async () => {
  await uncachedDriveRecord()
  const source = librarySource()
  const open = vi.spyOn(localDocumentStorage, 'open')
  const listed = await source.list()
  expect(listed.map((item) => item.id)).toContain(id)

  const selected = await source.read(listed.find((item) => item.id === id)!)
  expect(open).not.toHaveBeenCalled()
  expect(readConceptFile).not.toHaveBeenCalled()
  expect(selected.existingId).toBe(id)
  expect(selected.origin).toBe('Google Drive')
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

it('falls back to the stored record when Drive metadata is unavailable during preview', async () => {
  await uncachedDriveRecord('Offline Drive document')
  vi.mocked(getFileMetadata).mockRejectedValueOnce(
    new Error('Reconnect Google Drive'),
  )
  const source = librarySource()
  const open = vi.spyOn(localDocumentStorage, 'open')
  const listed = await source.list()

  const selected = await source.read(listed.find((item) => item.id === id)!)
  expect(open).not.toHaveBeenCalled()
  expect(selected.existingId).toBe(id)
  expect(selected.file.name).toBe('Offline Drive document')
  expect(selected.filename).toBe('Offline Drive document.concept')
  expect(selected.size).toBe(0)
  expect(await databaseNames()).not.toContain(`concept-document:${id}`)
  expect((await localDocumentStorage.get(id))?.drive?.dirty).not.toBe(true)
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

  const source = librarySource()
  const listed = await source.list()
  const selected = await source.read(
    listed.find((item) => item.id === info.id)!,
  )
  expect(selected.existingId).toBe(info.id)
  expect(selected.origin).toBe(storageLocations.local.label)
  const preview = new Doc()
  docs.push(preview)
  applyUpdate(preview, selected.file.update)
  expect(preview.get('root', XmlText).toString()).toBe('Local content')
})
