import 'fake-indexeddb/auto'
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb'
import { Doc } from 'yjs'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { localDocumentStorage } from './storage'
import type { DocumentInfo, DocumentPersistence } from './storage'
import { DocumentSync, getSaveStatus } from './sync'
import {
  getFileMetadata,
  readConceptFile,
  updateConceptFile,
} from './drive/api'

vi.mock('sonner', () => ({ toast: { error: vi.fn() } }))

vi.mock('./drive/api', () => ({
  DriveError: class extends Error {
    constructor(
      readonly status: number,
      message: string,
    ) {
      super(message)
    }
  },
  isDriveFileReadOnly: () => false,
  getFileMetadata: vi.fn(),
  readConceptFile: vi.fn(),
  updateConceptFile: vi.fn(),
}))

const read = vi.mocked(readConceptFile)
const metadata = vi.mocked(getFileMetadata)
const write = vi.mocked(updateConceptFile)

let docs: Array<Doc>
let sessions: Array<DocumentPersistence>
let session: DocumentSync | undefined

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((done, fail) => {
    resolve = done
    reject = fail
  })
  return { promise, resolve, reject }
}

function abortUpdateWrites(isDown: () => boolean) {
  const originalAdd = IDBObjectStore.prototype.add
  return vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (
    this: IDBObjectStore,
    ...args: Parameters<typeof originalAdd>
  ) {
    const request = originalAdd.call(this, ...args)
    if (isDown() && this.name === 'updates') {
      request.addEventListener('error', (event) => {
        request.onerror = null
        event.preventDefault()
      })
      this.transaction.abort()
    }
    return request
  })
}

function guardedPersistence(
  persistence: DocumentPersistence,
  isDown: () => boolean,
): DocumentPersistence {
  return {
    whenSynced: persistence.whenSynced,
    async flush() {
      if (isDown()) throw new Error('Local storage is unavailable.')
      await persistence.flush?.()
    },
    destroy: () => persistence.destroy(),
  }
}

async function openLocalDocument(info: DocumentInfo, isDown: () => boolean) {
  const doc = new Doc()
  docs.push(doc)
  const persistence = localDocumentStorage.open(info.id, doc)
  sessions.push(persistence)
  await persistence.whenSynced
  session = new DocumentSync(info, doc, guardedPersistence(persistence, isDown))
  await session.start()
  return doc
}

async function reloadDocument(id: string, text: string) {
  if (session) await session.stop()
  session = undefined
  await Promise.all(sessions.map((item) => item.destroy()))
  sessions = []
  const reloaded = new Doc()
  docs.push(reloaded)
  const persistence = localDocumentStorage.open(id, reloaded)
  sessions.push(persistence)
  await persistence.whenSynced
  expect(reloaded.getText('root').toString()).toBe(text)
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('indexedDB', new IDBFactory())
  docs = []
  sessions = []
})

afterEach(async () => {
  if (session) await session.stop()
  session = undefined
  await Promise.all(sessions.map((item) => item.destroy()))
  docs.forEach((doc) => doc.destroy())
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('retries a failed local save to disk and preserves the edit after reload', async () => {
  let storageDown = false
  const info = await localDocumentStorage.create()
  const doc = await openLocalDocument(info, () => storageDown)
  expect(getSaveStatus(info.id).phase).toBe('local')

  storageDown = true
  abortUpdateWrites(() => storageDown)
  doc.getText('root').insert(0, 'Original text')
  await vi.waitFor(() => {
    expect(getSaveStatus(info.id).phase).toBe('error')
  })
  expect(toast.error).toHaveBeenCalledOnce()

  storageDown = false
  await session!.sync(true)
  expect(getSaveStatus(info.id).phase).toBe('local')

  await reloadDocument(info.id, 'Original text')
})

it('reports a failed local save as an error while offline, retries locally with zero Drive requests, and preserves the edit after reload', async () => {
  const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
  try {
    let storageDown = false
    const info = await localDocumentStorage.create()
    const doc = await openLocalDocument(info, () => storageDown)
    expect(getSaveStatus(info.id).phase).toBe('local')

    storageDown = true
    abortUpdateWrites(() => storageDown)
    doc.getText('root').insert(0, 'Offline edit')
    await vi.waitFor(() => {
      expect(getSaveStatus(info.id).phase).toBe('error')
    })
    expect(toast.error).toHaveBeenCalledOnce()

    storageDown = false
    await session!.sync(true)
    expect(getSaveStatus(info.id).phase).toBe('local')
    expect(read).not.toHaveBeenCalled()
    expect(metadata).not.toHaveBeenCalled()
    expect(write).not.toHaveBeenCalled()

    await reloadDocument(info.id, 'Offline edit')
  } finally {
    onLine.mockRestore()
  }
})

it('does not report a stale retry as saved when a newer edit fails', async () => {
  const pending: Array<ReturnType<typeof deferred<void>>> = []
  let storageDown = false
  let gateFlushes = false
  const flush = vi.fn(async () => {
    if (storageDown) throw new Error('Local storage is unavailable.')
    if (gateFlushes) {
      const gate = deferred<void>()
      pending.push(gate)
      await gate.promise
    }
  })
  const info: DocumentInfo = {
    id: crypto.randomUUID(),
    name: 'Local document',
    updatedAt: 0,
  }
  const doc = new Doc()
  docs.push(doc)
  session = new DocumentSync(info, doc, {
    whenSynced: Promise.resolve(),
    flush,
    destroy: async () => {},
  })
  await session.start()

  storageDown = true
  doc.getText('root').insert(0, 'first')
  await vi.waitFor(() => {
    expect(getSaveStatus(info.id).phase).toBe('error')
  })

  storageDown = false
  gateFlushes = true
  const retry = session.sync(true)
  await vi.waitFor(() => expect(pending).toHaveLength(1))
  doc.getText('root').insert(5, ' second')
  await vi.waitFor(() => expect(pending).toHaveLength(2))

  pending[0].resolve()
  await retry
  expect(getSaveStatus(info.id).phase).toBe('saving')

  pending[1].reject(new Error('Local storage is unavailable.'))
  await vi.waitFor(() => {
    expect(getSaveStatus(info.id).phase).toBe('error')
  })
  gateFlushes = false
})

it('ignores a stale retry rejection after a newer edit saved', async () => {
  const pending: Array<ReturnType<typeof deferred<void>>> = []
  let gateFlushes = false
  const flush = vi.fn(async () => {
    if (gateFlushes) {
      const gate = deferred<void>()
      pending.push(gate)
      await gate.promise
    }
  })
  const info: DocumentInfo = {
    id: crypto.randomUUID(),
    name: 'Local document',
    updatedAt: 0,
  }
  const doc = new Doc()
  docs.push(doc)
  session = new DocumentSync(info, doc, {
    whenSynced: Promise.resolve(),
    flush,
    destroy: async () => {},
  })
  await session.start()
  expect(getSaveStatus(info.id).phase).toBe('local')

  gateFlushes = true
  doc.getText('root').insert(0, 'first')
  await vi.waitFor(() => expect(pending).toHaveLength(1))
  const retry = session.sync(true)
  await vi.waitFor(() => expect(pending).toHaveLength(2))
  doc.getText('root').insert(5, ' second')
  await vi.waitFor(() => expect(pending).toHaveLength(3))

  pending[0].resolve()
  pending[2].resolve()
  await vi.waitFor(() => {
    expect(getSaveStatus(info.id).phase).toBe('local')
  })

  pending[1].reject(new Error('Local storage is unavailable.'))
  await retry
  expect(getSaveStatus(info.id).phase).toBe('local')
  expect(toast.error).not.toHaveBeenCalled()
  gateFlushes = false
})
