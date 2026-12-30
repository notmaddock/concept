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

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('indexedDB', new IDBFactory())
  docs = []
  sessions = []
})

afterEach(async () => {
  if (session) await session.stop()
  await Promise.all(sessions.map((item) => item.destroy()))
  docs.forEach((doc) => doc.destroy())
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('retries a failed local save to disk and preserves the edit after reload', async () => {
  const info = await localDocumentStorage.create()
  const doc = new Doc()
  docs.push(doc)
  const persistence = localDocumentStorage.open(info.id, doc)
  sessions.push(persistence)
  await persistence.whenSynced

  let storageDown = false
  const guarded: DocumentPersistence = {
    whenSynced: persistence.whenSynced,
    async flush() {
      if (storageDown) throw new Error('Local storage is unavailable.')
      await persistence.flush?.()
    },
    destroy: () => persistence.destroy(),
  }
  session = new DocumentSync(info, doc, guarded)
  await session.start()
  expect(getSaveStatus(info.id).phase).toBe('local')

  const originalAdd = IDBObjectStore.prototype.add
  storageDown = true
  vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (
    this: IDBObjectStore,
    ...args: Parameters<typeof originalAdd>
  ) {
    const request = originalAdd.call(this, ...args)
    if (storageDown && this.name === 'updates') {
      request.addEventListener('error', (event) => {
        request.onerror = null
        event.preventDefault()
      })
      this.transaction.abort()
    }
    return request
  })

  doc.getText('root').insert(0, 'Original text')
  await vi.waitFor(() => {
    expect(getSaveStatus(info.id).phase).toBe('error')
  })
  expect(toast.error).toHaveBeenCalledOnce()

  storageDown = false
  await session.sync(true)
  expect(getSaveStatus(info.id).phase).toBe('local')

  await session.stop()
  session = undefined
  await persistence.destroy()
  sessions = []

  const reloaded = new Doc()
  docs.push(reloaded)
  const reloadedPersistence = localDocumentStorage.open(info.id, reloaded)
  sessions.push(reloadedPersistence)
  await reloadedPersistence.whenSynced
  expect(reloaded.getText('root').toString()).toBe('Original text')
})

it('reports a failed local save as an error while offline and retries locally with zero Drive requests', async () => {
  const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
  try {
    let storageDown = false
    const flush = vi.fn(async () => {
      if (storageDown) throw new Error('Local storage is unavailable.')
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

    storageDown = true
    doc.getText('root').insert(0, 'Offline edit')
    await vi.waitFor(() => {
      expect(getSaveStatus(info.id).phase).toBe('error')
    })
    expect(getSaveStatus(info.id).phase).not.toBe('offline')
    expect(toast.error).toHaveBeenCalledOnce()

    storageDown = false
    await session.sync(true)
    expect(getSaveStatus(info.id).phase).toBe('local')
    expect(read).not.toHaveBeenCalled()
    expect(metadata).not.toHaveBeenCalled()
    expect(write).not.toHaveBeenCalled()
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
