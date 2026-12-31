import { assetRetryPolicy, packageLimits } from './limits'
import {
  assetReferenceField,
  registerAssetReferenceCollector,
} from './references'
import { Blob as NodeBlob } from 'node:buffer'
import {
  PackageSizeError,
  readPackage,
  snapshotRevision,
  writePackage,
} from './package'
import type * as PackageModule from './package'
import { attachDocumentAssets, captureRevisionSnapshot } from './working'
import { describeAsset } from './assets'
import type { AssetRecord, AssetRepository } from './assets'
import {
  applyUpdate,
  Doc,
  encodeStateAsUpdate,
  encodeStateVector,
  XmlElement,
} from 'yjs'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { serializeConcept } from './serialization'
import {
  DocumentSync,
  documentSessions,
  getSaveStatus,
  setRevisionMetadataRequested,
} from './sync'
import { setLiveCollaborationEnabled } from './realtime/preferences'
import type { RealtimeProvider, RealtimeState } from './realtime/realtime'
import {
  DriveError,
  getFileMetadata,
  readConceptFile,
  updateConceptFile,
} from './drive/api'
import type { DocumentInfo } from './storage'

vi.mock('sonner', () => ({ toast: { error: vi.fn() } }))

vi.mock('./package', async (importOriginal) => {
  const actual = await importOriginal<typeof PackageModule>()
  return { ...actual, snapshotRevision: vi.fn(actual.snapshotRevision) }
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
  readConceptFile: vi.fn(),
  getFileMetadata: vi.fn(),
  updateConceptFile: vi.fn(),
}))
vi.mock('./storage', () => ({
  localDocumentStorage: {
    patch: vi.fn(
      async (_id: string, update: (current: DocumentInfo) => DocumentInfo) => {
        info = update(info)
        return info
      },
    ),
  },
}))

let info: DocumentInfo
let local: Doc
let remote: Doc
let session: DocumentSync
let repository: AssetRepository
let records: Map<string, AssetRecord>
let unsubscribeAssets: () => void
let unregisterCollector: () => void
const defaultBytes = packageLimits.packageBytes
let previousRetryJitter: number
const read = vi.mocked(readConceptFile)
const metadata = vi.mocked(getFileMetadata)
const write = vi.mocked(updateConceptFile)
const flush = vi.fn(async () => {})

function version(etag: string) {
  return {
    etag,
    file: {
      id: 'drive-file',
      name: 'Test.concept',
      mimeType: 'application/vnd.concept+json',
      headRevisionId: etag,
      capabilities: undefined as
        { canEdit?: boolean; canModifyContent?: boolean } | undefined,
    },
  }
}

function legacyBytes(name: string, doc: Doc) {
  return new Uint8Array(new TextEncoder().encode(serializeConcept(name, doc)))
}

async function mergePackage(doc: Doc, content: Uint8Array) {
  const result = await readPackage(content)
  if (result.kind !== 'complete')
    throw new Error('Expected complete saved package')
  applyUpdate(doc, result.snapshot.update)
}

async function start() {
  session = new DocumentSync(info, local, {
    whenSynced: Promise.resolve(),
    flush,
    destroy: async () => {},
  })
  await session.start()
}

function fakeRealtime() {
  const listeners = new Set<() => void>()
  let state: RealtimeState = { status: 'disconnected', peers: 0 }
  const provider: RealtimeProvider = {
    handle: { storage: 'google-drive', fileId: 'drive-file' },
    awareness: {} as RealtimeProvider['awareness'],
    connect: vi.fn(() => {
      state = { status: 'connecting', peers: 0 }
      listeners.forEach((listener) => listener())
    }),
    disconnect: vi.fn(() => {
      state = { status: 'disconnected', peers: 0 }
    }),
    close: vi.fn(),
    attach: vi.fn(),
    detach: vi.fn(),
    sendCapabilities: vi.fn(),
    notifyPublication: vi.fn(),
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    getState: () => state,
  }
  return provider
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

beforeEach(() => {
  vi.stubGlobal('Blob', NodeBlob)
  previousRetryJitter = assetRetryPolicy.jitter
  assetRetryPolicy.jitter = 0
  unregisterCollector = registerAssetReferenceCollector('test-asset', (node) =>
    assetReferenceField(node, '__assetId'),
  )
  records = new Map()
  const listeners = new Set<(id: AssetRecord['descriptor']['id']) => void>()
  repository = {
    closed: false,
    documentId: 'test',
    async put(blob) {
      const descriptor = await describeAsset(blob)
      records.set(descriptor.id, { descriptor, blob })
      listeners.forEach((listener) => listener(descriptor.id))
      return descriptor
    },
    async putMany(blobs) {
      return Promise.all(blobs.map((blob) => this.put(blob)))
    },
    async get(id) {
      return records.get(id)?.blob
    },
    async list() {
      return [...records.values()].map((record) => record.descriptor)
    },
    async importAssets(assets, _signal, checkInventory) {
      const inventory = new Map(records)
      for (const asset of assets) inventory.set(asset.descriptor.id, asset)
      checkInventory?.(
        Array.from(inventory.values(), (asset) => asset.descriptor),
      )
      for (const asset of assets) {
        records.set(asset.descriptor.id, asset)
        listeners.forEach((listener) => listener(asset.descriptor.id))
      }
      return assets.map((asset) => asset.descriptor)
    },
    pin: () => ({ release() {} }),
    async flush() {},
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    close() {},
  }
  vi.useFakeTimers()
  vi.clearAllMocks()
  info = {
    id: crypto.randomUUID(),
    name: 'Test',
    updatedAt: 0,
    drive: { fileId: 'drive-file', offlineAvailable: true },
  }
  remote = new Doc()
  remote.getMap('metadata').set('name', 'Test')
  remote.getText('root').insert(0, 'base')
  local = new Doc()
  applyUpdate(local, encodeStateAsUpdate(remote))
  unsubscribeAssets = attachDocumentAssets(local, repository)
  read.mockImplementation(async () => ({
    ...version('"base"'),
    content: legacyBytes('Test', remote),
  }))
  metadata.mockResolvedValue(version('"base"'))
  write.mockResolvedValue(version('"saved"'))
})

afterEach(async () => {
  setLiveCollaborationEnabled(true)
  await session.stop()
  setRevisionMetadataRequested(info.id, false)
  unsubscribeAssets()
  unregisterCollector()
  packageLimits.packageBytes = defaultBytes
  assetRetryPolicy.jitter = previousRetryJitter
  vi.unstubAllGlobals()
  local.destroy()
  remote.destroy()
  vi.useRealTimers()
})

it('connects and disconnects the realtime provider with the live collaboration preference', async () => {
  const provider = fakeRealtime()
  session = new DocumentSync(
    info,
    local,
    { whenSynced: Promise.resolve(), flush, destroy: async () => {} },
    undefined,
    false,
    provider,
  )
  await session.start()
  expect(provider.connect).toHaveBeenCalledOnce()
  expect(getSaveStatus(info.id).realtime?.status).toBe('connecting')

  setLiveCollaborationEnabled(false)
  expect(provider.disconnect).toHaveBeenCalledOnce()
  expect(getSaveStatus(info.id).realtime?.status).toBe('disabled')

  setLiveCollaborationEnabled(true)
  expect(provider.connect).toHaveBeenCalledTimes(2)
  expect(getSaveStatus(info.id).realtime?.status).toBe('connecting')
})

it('creates the realtime provider lazily when collaboration is enabled later', async () => {
  setLiveCollaborationEnabled(false)
  const provider = fakeRealtime()
  const createRealtime = vi.fn(async () => provider)
  session = new DocumentSync(
    info,
    local,
    { whenSynced: Promise.resolve(), flush, destroy: async () => {} },
    undefined,
    false,
    undefined,
    createRealtime,
  )
  await session.start()
  expect(createRealtime).not.toHaveBeenCalled()
  expect(provider.connect).not.toHaveBeenCalled()

  setLiveCollaborationEnabled(true)
  await vi.waitFor(() => expect(provider.connect).toHaveBeenCalledOnce())
  expect(createRealtime).toHaveBeenCalledOnce()
  expect(provider.attach).toHaveBeenCalledWith(local)
})

it('waits for three idle seconds and does not write a clean document', async () => {
  await start()
  await vi.advanceTimersByTimeAsync(120_000)
  expect(write).not.toHaveBeenCalled()
  local.getText('root').insert(4, ' local')
  await vi.advanceTimersByTimeAsync(2999)
  expect(write).not.toHaveBeenCalled()
  expect(getSaveStatus(info.id).phase).toBe('pending')
  await vi.advanceTimersByTimeAsync(1)
  expect(getSaveStatus(info.id).phase).toBe('saving')
  await session.sync()
  expect(write).toHaveBeenCalledOnce()
  expect(write.mock.calls[0][3]).toBe('"base"')
  await session.sync()
  expect(getSaveStatus(info.id).phase).toBe('synced')
  await vi.advanceTimersByTimeAsync(120_000)
  expect(write).toHaveBeenCalledOnce()
})

it('forces a save at sixty seconds while edits keep resetting the idle timer', async () => {
  await start()
  local.getText('root').insert(0, '0')
  for (let second = 1; second < 60; second++) {
    await vi.advanceTimersByTimeAsync(1000)
    local.getText('root').insert(0, `${second}`)
  }
  expect(write).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1000)
  expect(getSaveStatus(info.id).phase).toBe('saving')
  await session.sync()
  expect(write).toHaveBeenCalledOnce()
})

it('checks only metadata when focus returns to an unchanged clean document', async () => {
  await start()
  read.mockClear()
  window.dispatchEvent(new Event('focus'))
  await session.sync()
  expect(metadata).toHaveBeenCalledExactlyOnceWith(
    'drive-file',
    expect.any(AbortSignal),
    undefined,
  )
  expect(read).not.toHaveBeenCalled()
  expect(write).not.toHaveBeenCalled()
  expect(getSaveStatus(info.id).phase).toBe('synced')
})

it('uploads local edits after an unchanged focus check without downloading content', async () => {
  await start()
  read.mockClear()
  local.getMap('settings').set('local-edit', true)
  await session.sync(true)
  expect(metadata).toHaveBeenCalledOnce()
  expect(read).not.toHaveBeenCalled()
  expect(write).toHaveBeenCalledOnce()
  expect(write.mock.calls[0][3]).toBe('"base"')
  const saved = new Doc()
  await mergePackage(saved, write.mock.calls[0][2])
  expect(saved.getMap('settings').get('local-edit')).toBe(true)
  expect(getSaveStatus(info.id).phase).toBe('synced')
  saved.destroy()
})

it('reuses changed focus metadata while reconciling remote and local edits', async () => {
  await start()
  read.mockClear()
  local.getMap('settings').set('local-edit', true)
  remote.getMap('settings').set('remote-edit', true)
  const changed = version('"external-change"')
  metadata.mockResolvedValueOnce(changed)
  read.mockResolvedValueOnce({
    ...changed,
    content: legacyBytes('Test', remote),
  })
  await session.sync(true)
  expect(metadata).toHaveBeenCalledOnce()
  expect(read).toHaveBeenCalledExactlyOnceWith(
    'drive-file',
    expect.any(AbortSignal),
    changed,
    undefined,
  )
  expect(write.mock.calls[0][3]).toBe(changed.etag)
  const saved = new Doc()
  await mergePackage(saved, write.mock.calls[0][2])
  expect(saved.getMap('settings').toJSON()).toEqual({
    'local-edit': true,
    'remote-edit': true,
  })
  saved.destroy()
})

it('merges remote changes and retries each stale ETag without losing local edits', async () => {
  await start()
  local.getMap('settings').set('local', true)
  remote.getMap('settings').set('remote', 'first')
  read.mockResolvedValueOnce({
    ...version('"remote-1"'),
    content: legacyBytes('Test', remote),
  })
  remote.getMap('settings').set('another', 'second')
  read.mockResolvedValueOnce({
    ...version('"remote-2"'),
    content: legacyBytes('Test', remote),
  })
  write
    .mockRejectedValueOnce(new DriveError(412, 'conflict'))
    .mockRejectedValueOnce(new DriveError(412, 'conflict'))
  await session.sync()
  expect(write.mock.calls.map((call) => call[3])).toEqual([
    '"base"',
    '"remote-1"',
    '"remote-2"',
  ])
  const saved = new Doc()
  await mergePackage(saved, write.mock.calls[2][2])
  expect(saved.getMap('settings').toJSON()).toEqual({
    local: true,
    remote: 'first',
    another: 'second',
  })
  expect(local.getMap('settings').toJSON()).toEqual(
    saved.getMap('settings').toJSON(),
  )
  expect(getSaveStatus(info.id).phase).toBe('synced')
  saved.destroy()
})

it('keeps edits made during upload pending until a later conditional upload', async () => {
  await start()
  local.getMap('settings').set('first', true)
  const uploading = deferred<ReturnType<typeof version>>()
  const entered = deferred<void>()
  write.mockImplementationOnce(() => {
    entered.resolve()
    return uploading.promise
  })
  const saving = session.sync()
  await entered.promise
  local.getMap('settings').set('during-upload', true)
  uploading.resolve(version('"first-save"'))
  await saving
  expect(getSaveStatus(info.id).phase).toBe('pending')
  expect(write).toHaveBeenCalledOnce()
  await vi.advanceTimersByTimeAsync(3000)
  expect(getSaveStatus(info.id).phase).toBe('saving')
  await session.sync()
  expect(write).toHaveBeenCalledTimes(2)
  expect(write.mock.calls[1][3]).toBe('"first-save"')
  const saved = new Doc()
  await mergePackage(saved, write.mock.calls[1][2])
  expect(saved.getMap('settings').get('during-upload')).toBe(true)
  saved.destroy()
})

it('uploads deletion-only changes even when the Yjs state vector is unchanged', async () => {
  await start()
  const before = encodeStateVector(local)
  local.getText('root').delete(0, 4)
  expect(encodeStateVector(local)).toEqual(before)
  await vi.advanceTimersByTimeAsync(3000)
  expect(getSaveStatus(info.id).phase).toBe('saving')
  await session.sync()
  expect(write).toHaveBeenCalledOnce()
  const saved = new Doc()
  await mergePackage(saved, write.mock.calls[0][2])
  expect(saved.getText('root').toString()).toBe('')
  saved.destroy()
})

it('stops timers, event-triggered reads, and document subscriptions', async () => {
  await start()
  local.getMap('settings').set('pending', true)
  await session.stop()
  expect(documentSessions.has(info.id)).toBe(false)
  local.getMap('settings').set('after-stop', true)
  window.dispatchEvent(new Event('focus'))
  window.dispatchEvent(new Event('online'))
  await vi.advanceTimersByTimeAsync(120_000)
  expect(read).toHaveBeenCalledOnce()
  expect(metadata).not.toHaveBeenCalled()
  expect(write).not.toHaveBeenCalled()
})

it('keeps an edit pending when it arrives during the final clean-sync flush', async () => {
  await start()
  const finishing = deferred<void>()
  const entered = deferred<void>()
  flush.mockImplementationOnce(() => {
    entered.resolve()
    return finishing.promise
  })
  const checking = session.sync(true)
  await entered.promise
  local.getMap('settings').set('during-final-flush', true)
  finishing.resolve()
  await checking
  expect(getSaveStatus(info.id).phase).toBe('pending')
  expect(write).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(3000)
  expect(getSaveStatus(info.id).phase).toBe('saving')
  await session.sync()
  expect(write).toHaveBeenCalledOnce()
})

it('adopts an external Drive filename even when the embedded name is older', async () => {
  await start()
  const renamed = version('"renamed"')
  renamed.file.name = 'External name.concept'
  metadata.mockResolvedValueOnce(renamed)
  read.mockResolvedValueOnce({
    ...renamed,
    content: legacyBytes('Test', remote),
  })
  write.mockResolvedValueOnce(renamed)
  await session.sync(true)
  expect(local.getMap('metadata').get('name')).toBe('External name')
  expect(info.name).toBe('External name')
  expect(info.drive?.remoteFilename).toBe('External name.concept')
  expect(write.mock.calls[0][1]).toBe('External name')
  expect(write.mock.calls[0][4]).toBe('External name.concept')
})

it('preserves a pending app rename across a remote check and renames the Drive file', async () => {
  await start()
  local.getMap('metadata').set('name', 'App name')
  const renamed = version('"app-renamed"')
  renamed.file.name = 'App name.concept'
  write.mockResolvedValueOnce(renamed)
  await session.sync(true)
  expect(local.getMap('metadata').get('name')).toBe('App name')
  expect(info.name).toBe('App name')
  expect(write).toHaveBeenCalledOnce()
  expect(write.mock.calls[0][1]).toBe('App name')
  expect(write.mock.calls[0][4]).toBeUndefined()
  expect(info.drive?.remoteFilename).toBe('App name.concept')
})

it('shows a toast and retains a pending rename when Drive rejects it', async () => {
  await start()
  local.getMap('metadata').set('name', 'Pending name')
  write.mockRejectedValueOnce(new DriveError(403, 'Read only'))
  await session.sync()
  expect(toast.error).toHaveBeenCalledWith(
    'Could not rename the file on Google Drive.',
    { id: `drive-rename:${info.id}` },
  )
  expect(local.getMap('metadata').get('name')).toBe('Pending name')
  expect(info.drive?.dirty).toBe(true)
  expect(getSaveStatus(info.id).phase).toBe('error')
})

it('detects read-only capabilities on download and propagates readOnly to DocumentInfo', async () => {
  const roVersion = version('"ro-version"')
  roVersion.file.capabilities = { canEdit: false, canModifyContent: false }
  read.mockResolvedValueOnce({
    ...roVersion,
    content: legacyBytes(info.name, remote),
  })

  await start()

  expect(info.readOnly).toBe(true)
  expect(info.drive?.readOnly).toBe(true)
  expect(getSaveStatus(info.id).readOnly).toBe(true)
  expect(getSaveStatus(info.id).phase).toBe('synced')
})

it('does not mark dirty or attempt upload when local doc is modified in read-only mode', async () => {
  info.readOnly = true
  info.drive = { ...info.drive!, readOnly: true }

  await start()

  local.getMap('settings').set('theme', 'dark')
  expect(getSaveStatus(info.id).readOnly).toBe(true)
  expect(info.drive.dirty).toBe(false)

  await vi.advanceTimersByTimeAsync(5000)
  expect(write).not.toHaveBeenCalled()

  await session.sync(true)
  expect(write).not.toHaveBeenCalled()
})

it('preserves unsynced edits after Drive access becomes view-only', async () => {
  info.drive!.offlineAvailable = false
  await start()
  local.getMap('settings').set('unsynced-edit', 'recover me')
  const readonly = version('"view-only"')
  readonly.file.capabilities = { canEdit: false }
  metadata.mockResolvedValue(readonly)
  read.mockResolvedValue({
    ...readonly,
    content: legacyBytes(info.name, remote),
  })

  await session.sync(true)

  expect(write).not.toHaveBeenCalled()
  expect(local.getMap('settings').get('unsynced-edit')).toBe('recover me')
  expect(info).toMatchObject({ readOnly: true, drive: { dirty: true } })
  expect(getSaveStatus(info.id)).toMatchObject({
    phase: 'error',
    readOnly: true,
  })
  expect(getSaveStatus(info.id).error).toContain('preserved in this browser')
  await vi.advanceTimersByTimeAsync(120_000)
  expect(write).not.toHaveBeenCalled()
})

it('retains recoverable cached edits when reopening a view-only document', async () => {
  info.readOnly = true
  info.drive = { ...info.drive!, readOnly: true, dirty: true }
  local.getMap('settings').set('cached-edit', 'recover me')
  const readonly = version('"view-only"')
  readonly.file.capabilities = { canEdit: false }
  read.mockResolvedValue({
    ...readonly,
    content: legacyBytes(info.name, remote),
  })

  await start()

  expect(info.drive.dirty).toBe(true)
  expect(local.getMap('settings').get('cached-edit')).toBe('recover me')
  expect(getSaveStatus(info.id).phase).toBe('error')
  expect(write).not.toHaveBeenCalled()
})

it('detects permissions changing without a content ETag change', async () => {
  await start()
  const readonly = version('"base"')
  readonly.file.capabilities = { canEdit: false }
  metadata.mockResolvedValue(readonly)
  read.mockResolvedValue({
    ...readonly,
    content: legacyBytes(info.name, remote),
  })

  await session.sync(true)

  expect(info.readOnly).toBe(true)
  expect(getSaveStatus(info.id).readOnly).toBe(true)

  const editable = version('"base"')
  editable.file.capabilities = { canEdit: true }
  metadata.mockResolvedValue(editable)
  read.mockResolvedValue({
    ...editable,
    content: legacyBytes(info.name, remote),
  })
  await session.sync(true)

  expect(info.readOnly).toBe(false)
  expect(getSaveStatus(info.id).readOnly).toBe(false)
})

async function assetRecord(text: string): Promise<AssetRecord> {
  const blob = new Blob([text])
  return { blob, descriptor: await describeAsset(blob) }
}

function referenceAsset(record: AssetRecord) {
  const node = new XmlElement('test-asset')
  node.setAttribute('__type', 'test-asset')
  node.setAttribute('__assetId', record.descriptor.id)
  local.getText('root').insertEmbed(0, node)
  return node
}

function packageBytes(doc: Doc, assets: ReadonlyArray<AssetRecord>) {
  return writePackage({
    name: 'Test',
    update: encodeStateAsUpdate(doc),
    assets: [...assets],
    requiredFeatures: [],
  })
}

it('unions retained inventories through conflict retries, including unreferenced imported assets', async () => {
  const localAsset = await assetRecord('local attachment')
  const firstRemoteAsset = await assetRecord('remote attachment')
  const conflictAsset = await assetRecord('concurrent attachment')
  records.set(localAsset.descriptor.id, localAsset)
  read.mockResolvedValueOnce({
    ...version('"base"'),
    content: await packageBytes(remote, [firstRemoteAsset]),
  })
  await start()
  local.getMap('settings').set('local-edit', true)
  remote.getMap('settings').set('remote-edit', true)
  read.mockResolvedValueOnce({
    ...version('"conflict"'),
    content: await packageBytes(remote, [firstRemoteAsset, conflictAsset]),
  })
  write.mockRejectedValueOnce(new DriveError(412, 'conflict'))
  await session.sync()
  expect(write).toHaveBeenCalledTimes(2)
  const result = await readPackage(write.mock.calls[1][2])
  expect(result.kind).toBe('complete')
  if (result.kind !== 'complete') throw new Error('Expected complete package')
  expect(
    result.snapshot.assets.map((asset) => asset.descriptor.id).sort(),
  ).toEqual(
    [localAsset, firstRemoteAsset, conflictAsset]
      .map((asset) => asset.descriptor.id)
      .sort(),
  )
  const saved = new Doc()
  applyUpdate(saved, result.snapshot.update)
  expect(saved.getMap('settings').toJSON()).toEqual({
    'local-edit': true,
    'remote-edit': true,
  })
  saved.destroy()
})

it('does not acknowledge an asset replacement that occurs during an older upload', async () => {
  const original = await assetRecord('original bytes')
  const replacement = await assetRecord('replacement bytes')
  await start()
  records.set(original.descriptor.id, original)
  const node = referenceAsset(original)
  const uploading = deferred<ReturnType<typeof version>>()
  const entered = deferred<void>()
  write.mockImplementationOnce(() => {
    entered.resolve()
    return uploading.promise
  })
  const saving = session.sync()
  await entered.promise
  records.set(replacement.descriptor.id, replacement)
  node.setAttribute('__assetId', replacement.descriptor.id)
  uploading.resolve(version('"first-save"'))
  await saving
  expect(getSaveStatus(info.id).phase).toBe('pending')
  const first = await readPackage(write.mock.calls[0][2])
  if (first.kind !== 'complete') throw new Error('Expected complete package')
  expect(first.snapshot.assets.map((asset) => asset.descriptor.id)).toEqual([
    original.descriptor.id,
  ])
  await session.sync()
  const second = await readPackage(write.mock.calls[1][2])
  if (second.kind !== 'complete') throw new Error('Expected complete package')
  expect(
    second.snapshot.assets.map((asset) => asset.descriptor.id).sort(),
  ).toEqual([original.descriptor.id, replacement.descriptor.id].sort())
  expect(getSaveStatus(info.id).phase).toBe('synced')
})

it('preserves missing references and unrelated text locally without overwriting complete remote bytes', async () => {
  await start()
  const unavailable = await assetRecord('not published yet')
  referenceAsset(unavailable)
  local.getMap('settings').set('unrelated-text-edit', 'keep locally')
  await session.sync()
  expect(write).not.toHaveBeenCalled()
  expect(getSaveStatus(info.id).phase).toBe('missing-assets')
  expect(info.drive?.dirty).toBe(true)
  expect(toast.error).not.toHaveBeenCalled()
  expect(local.getMap('settings').get('unrelated-text-edit')).toBe(
    'keep locally',
  )
  expect(local.getText('root').toDelta()[0].insert).toBeInstanceOf(XmlElement)
  await expect(session.setOfflineAvailable(true)).rejects.toMatchObject({
    code: 'incomplete-assets',
  })
})

it('recovers missing assets from a newer package before publishing pending text', async () => {
  await start()
  const arriving = await assetRecord('remote publication completed')
  referenceAsset(arriving)
  local.getMap('settings').set('local-edit', true)
  const published = version('"published"')
  metadata.mockResolvedValue(published)
  read.mockResolvedValue({
    ...published,
    content: await packageBytes(remote, [arriving]),
  })
  await session.sync()
  expect(read).toHaveBeenCalledTimes(2)
  expect(records.has(arriving.descriptor.id)).toBe(true)
  expect(write).toHaveBeenCalled()
  expect(getSaveStatus(info.id).phase).toBe('synced')
})

it('recovers multiple missing references in one foreground package check when publication hints are absent', async () => {
  const visibility = vi
    .spyOn(document, 'visibilityState', 'get')
    .mockReturnValue('visible')
  try {
    await start()
    const first = await assetRecord('first late publication')
    const second = await assetRecord('second late publication')
    referenceAsset(first)
    referenceAsset(second)
    await session.sync()
    expect(write).not.toHaveBeenCalled()
    expect(read).toHaveBeenCalledTimes(2)
    const published = version('"late-publication"')
    metadata.mockResolvedValue(published)
    read.mockResolvedValue({
      ...published,
      content: await packageBytes(remote, [first, second]),
    })
    await vi.advanceTimersByTimeAsync(assetRetryPolicy.initialMs - 1)
    expect(read).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1)
    await session.sync()
    expect(read).toHaveBeenCalledTimes(3)
    expect(records.has(first.descriptor.id)).toBe(true)
    expect(records.has(second.descriptor.id)).toBe(true)
    expect(getSaveStatus(info.id).phase).toBe('synced')
  } finally {
    visibility.mockRestore()
  }
})

it('pauses automatic missing-asset checks while hidden and wakes on visibility recovery', async () => {
  const visibility = vi
    .spyOn(document, 'visibilityState', 'get')
    .mockReturnValue('visible')
  try {
    await start()
    const arriving = await assetRecord('available after returning to tab')
    referenceAsset(arriving)
    await session.sync()
    visibility.mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    metadata.mockClear()
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect(metadata).not.toHaveBeenCalled()
    const published = version('"while-hidden"')
    metadata.mockResolvedValue(published)
    read.mockResolvedValue({
      ...published,
      content: await packageBytes(remote, [arriving]),
    })
    visibility.mockReturnValue('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    await session.sync()
    expect(records.has(arriving.descriptor.id)).toBe(true)
    expect(getSaveStatus(info.id).phase).toBe('synced')
  } finally {
    visibility.mockRestore()
  }
})

it('polls for a reference received while view-only without attempting a publication', async () => {
  const visibility = vi
    .spyOn(document, 'visibilityState', 'get')
    .mockReturnValue('visible')
  try {
    const readonly = version('"view-only"')
    readonly.file.capabilities = { canEdit: false }
    read.mockResolvedValueOnce({
      ...readonly,
      content: legacyBytes('Test', remote),
    })
    await start()
    const arriving = await assetRecord('readonly late asset')
    referenceAsset(arriving)
    const published = version('"readonly-publication"')
    published.file.capabilities = { canEdit: false }
    metadata.mockResolvedValue(published)
    read.mockResolvedValue({
      ...published,
      content: await packageBytes(remote, [arriving]),
    })
    // Account for the debounced missing-asset check (1500ms) before the poll timer.
    await vi.advanceTimersByTimeAsync(2000 + assetRetryPolicy.initialMs)
    await session.sync()
    expect(read).toHaveBeenCalledTimes(2)
    expect(records.has(arriving.descriptor.id)).toBe(true)
    expect(write).not.toHaveBeenCalled()
    expect(info.readOnly).toBe(true)
  } finally {
    visibility.mockRestore()
  }
})

it('reconciles a committed upload whose response was lost before deciding whether to upload again', async () => {
  await start()
  local.getMap('settings').set('committed-before-response-loss', true)
  write.mockImplementationOnce(async (_id, _name, content) => {
    await mergePackage(remote, content)
    const committed = version('"committed"')
    metadata.mockResolvedValue(committed)
    read.mockResolvedValue({
      ...committed,
      content: await packageBytes(remote, []),
    })
    throw new TypeError('Connection lost after commit')
  })
  await session.sync()
  expect(getSaveStatus(info.id).phase).toBe('error')
  expect(info.drive?.dirty).toBe(true)
  await vi.advanceTimersByTimeAsync(1000)
  await session.sync()
  expect(read).toHaveBeenCalledTimes(2)
  expect(write).toHaveBeenCalledOnce()
  expect(getSaveStatus(info.id).phase).toBe('synced')
  expect(info.drive?.etag).toBe('"committed"')
  expect(info.drive?.dirty).toBe(false)
})

it('ignores a late downloaded package after the owning session has stopped', async () => {
  await start()
  remote.getMap('settings').set('late-remote-edit', true)
  const arriving = await assetRecord('late remote bytes')
  const changed = version('"late-download"')
  metadata.mockResolvedValue(changed)
  const download = deferred<Awaited<ReturnType<typeof readConceptFile>>>()
  const entered = deferred<void>()
  read.mockImplementationOnce(() => {
    entered.resolve()
    return download.promise
  })
  const syncing = session.sync(true)
  await entered.promise
  const stopping = session.stop()
  download.resolve({
    ...changed,
    content: await packageBytes(remote, [arriving]),
  })
  await syncing
  await stopping
  expect(local.getMap('settings').has('late-remote-edit')).toBe(false)
  expect(records.has(arriving.descriptor.id)).toBe(false)
  expect(write).not.toHaveBeenCalled()
  expect(getSaveStatus(info.id)).toEqual({ phase: 'loading' })
})

it('does not publish a package when the session closes while resolving its captured assets', async () => {
  await start()
  const retained = await assetRecord('pin until capture completes')
  records.set(retained.descriptor.id, retained)
  local.getMap('settings').set('pending-local-edit', true)
  const lookup = deferred<Blob | undefined>()
  const entered = deferred<void>()
  const get = repository.get
  repository.get = async (id) => {
    entered.resolve()
    return id === retained.descriptor.id ? lookup.promise : get(id)
  }
  const saving = session.sync()
  await entered.promise
  const stopping = session.stop()
  lookup.resolve(retained.blob)
  await saving
  await stopping
  expect(write).not.toHaveBeenCalled()
  expect(info.drive?.dirty).toBe(true)
  expect(getSaveStatus(info.id)).toEqual({ phase: 'loading' })
})

it('uses foreground asset polling instead of rapid network retries after missing-asset recovery fails', async () => {
  const visibility = vi
    .spyOn(document, 'visibilityState', 'get')
    .mockReturnValue('visible')
  try {
    await start()
    const arriving = await assetRecord('published after temporary failure')
    referenceAsset(arriving)
    read.mockRejectedValueOnce(
      new DriveError(503, 'Drive temporarily unavailable'),
    )
    await session.sync()
    expect(read).toHaveBeenCalledTimes(2)
    expect(write).not.toHaveBeenCalled()
    expect(info.drive?.dirty).toBe(true)
    const published = version('"after-failure"')
    metadata.mockResolvedValue(published)
    read.mockResolvedValue({
      ...published,
      content: await packageBytes(remote, [arriving]),
    })
    await vi.advanceTimersByTimeAsync(assetRetryPolicy.initialMs - 1)
    expect(read).toHaveBeenCalledTimes(2)
    expect(metadata).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    await session.sync()
    expect(read).toHaveBeenCalledTimes(3)
    expect(records.has(arriving.descriptor.id)).toBe(true)
    expect(getSaveStatus(info.id).phase).toBe('synced')
  } finally {
    visibility.mockRestore()
  }
})

it('leaves explicit recovery failures to the calling action to report once', async () => {
  await start()
  referenceAsset(await assetRecord('unavailable during export'))
  read.mockRejectedValueOnce(
    new DriveError(503, 'Drive temporarily unavailable'),
  )
  await expect(session.recoverAssets()).rejects.toMatchObject({
    code: 'incomplete-assets',
  })
  expect(toast.error).not.toHaveBeenCalled()
  expect(write).not.toHaveBeenCalled()
  expect(info.drive?.dirty).toBe(true)
})

it('defers revision hashing for local flushes while the status popover is closed', async () => {
  info.drive = undefined
  await start()
  const hashing = vi.mocked(snapshotRevision)
  hashing.mockClear()
  flush.mockClear()
  for (let edit = 0; edit < 3; edit++) {
    local.getText('root').insert(0, `${edit}`)
    await vi.advanceTimersByTimeAsync(1)
  }
  expect(flush).toHaveBeenCalledTimes(3)
  expect(getSaveStatus(info.id).phase).toBe('local')
  expect(hashing).not.toHaveBeenCalled()
  expect(getSaveStatus(info.id).revision).toBeUndefined()
})

it('computes the latest revision on demand when revision metadata is requested', async () => {
  info.drive = undefined
  await start()
  const hashing = vi.mocked(snapshotRevision)
  hashing.mockClear()
  const asset = await assetRecord('display-only bytes')
  records.set(asset.descriptor.id, asset)
  referenceAsset(asset)
  local.getText('root').insert(0, 'edit ')
  await vi.advanceTimersByTimeAsync(1)
  expect(hashing).not.toHaveBeenCalled()
  expect(getSaveStatus(info.id).revision).toBeUndefined()

  setRevisionMetadataRequested(info.id, true)
  await vi.waitFor(() => expect(getSaveStatus(info.id).revision).toBeDefined())
  const expected = await captureRevisionSnapshot('Test', local)
  expect(getSaveStatus(info.id).revision).toBe(await hashing(expected))
  expect(getSaveStatus(info.id).size).toBe(
    expected.update.byteLength +
      expected.assets.reduce(
        (size, record) => size + record.descriptor.byteLength,
        0,
      ),
  )

  const before = getSaveStatus(info.id).revision
  local.getText('root').insert(0, 'more ')
  await vi.advanceTimersByTimeAsync(1)
  await vi.waitFor(() =>
    expect(getSaveStatus(info.id).revision).not.toBe(before),
  )
  const latest = await captureRevisionSnapshot('Test', local)
  expect(getSaveStatus(info.id).revision).toBe(await hashing(latest))

  setRevisionMetadataRequested(info.id, false)
  expect(getSaveStatus(info.id).revision).toBeUndefined()
  expect(getSaveStatus(info.id).size).toBeUndefined()
  hashing.mockClear()
  local.getText('root').insert(0, 'closed ')
  await vi.advanceTimersByTimeAsync(1)
  expect(hashing).not.toHaveBeenCalled()
  expect(getSaveStatus(info.id).revision).toBeUndefined()
  expect(getSaveStatus(info.id).size).toBeUndefined()

  setRevisionMetadataRequested(info.id, true)
  await vi.waitFor(() => expect(getSaveStatus(info.id).revision).toBeDefined())
  const reopened = await captureRevisionSnapshot('Test', local)
  expect(getSaveStatus(info.id).revision).toBe(await hashing(reopened))
})

it('picks up a revision metadata request that arrives before the session registers', async () => {
  info.drive = undefined
  setRevisionMetadataRequested(info.id, true)
  await start()
  await vi.waitFor(() => expect(getSaveStatus(info.id).revision).toBeDefined())
  const expected = await captureRevisionSnapshot('Test', local)
  expect(getSaveStatus(info.id).revision).toBe(await snapshotRevision(expected))
})

it('keeps the revision metadata request across a session restart', async () => {
  info.drive = undefined
  setRevisionMetadataRequested(info.id, true)
  await start()
  await vi.waitFor(() => expect(getSaveStatus(info.id).revision).toBeDefined())
  await session.stop()
  expect(getSaveStatus(info.id)).toEqual({ phase: 'loading' })
  session = new DocumentSync(info, local, {
    whenSynced: Promise.resolve(),
    flush,
    destroy: async () => {},
  })
  await session.start()
  await vi.waitFor(() => expect(getSaveStatus(info.id).revision).toBeDefined())
  const expected = await captureRevisionSnapshot('Test', local)
  expect(getSaveStatus(info.id).revision).toBe(await snapshotRevision(expected))
})

it('never computes display revision metadata for background sessions', async () => {
  info.drive = undefined
  session = new DocumentSync(
    info,
    local,
    { whenSynced: Promise.resolve(), flush, destroy: async () => {} },
    undefined,
    true,
  )
  const hashing = vi.mocked(snapshotRevision)
  hashing.mockClear()
  session.setRevisionMetadataRequested(true)
  await session.start()
  local.getText('root').insert(0, 'background ')
  await vi.advanceTimersByTimeAsync(1)
  expect(getSaveStatus(info.id).phase).toBe('loading')
  expect(hashing).not.toHaveBeenCalled()
})

it('skips revision metadata refresh during transient save phases', async () => {
  info.drive = undefined
  await start()
  const hashing = vi.mocked(snapshotRevision)
  hashing.mockClear()
  const finishing = deferred<void>()
  const entered = deferred<void>()
  flush.mockImplementationOnce(() => {
    entered.resolve()
    return finishing.promise
  })
  local.getText('root').insert(0, 'slow ')
  await entered.promise
  expect(getSaveStatus(info.id).phase).toBe('saving')
  setRevisionMetadataRequested(info.id, true)
  await vi.advanceTimersByTimeAsync(1)
  expect(hashing).not.toHaveBeenCalled()
  finishing.resolve()
  await vi.advanceTimersByTimeAsync(1)
  await vi.waitFor(() => expect(getSaveStatus(info.id).revision).toBeDefined())
  expect(hashing).toHaveBeenCalled()
  const expected = await captureRevisionSnapshot('Test', local)
  expect(getSaveStatus(info.id).revision).toBe(await hashing(expected))
})

it('keeps Drive revision comparisons intact while display metadata stays deferred', async () => {
  await start()
  const hashing = vi.mocked(snapshotRevision)
  hashing.mockClear()
  local.getMap('settings').set('drive-edit', true)
  await vi.advanceTimersByTimeAsync(2999)
  expect(write).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  await session.sync()
  expect(write).toHaveBeenCalledOnce()
  expect(getSaveStatus(info.id).phase).toBe('synced')
  expect(hashing).toHaveBeenCalled()
  expect(getSaveStatus(info.id).revision).toBeUndefined()
  expect(info.drive?.savedRevision).toBeDefined()

  setRevisionMetadataRequested(info.id, true)
  await vi.waitFor(() => expect(getSaveStatus(info.id).revision).toBeDefined())
  expect(getSaveStatus(info.id).revision).toBe(info.drive?.savedRevision)
  expect(getSaveStatus(info.id).revision).toBe(
    await hashing(await captureRevisionSnapshot('Test', local)),
  )

  metadata.mockClear()
  metadata.mockResolvedValue(version('"saved"'))
  await session.sync(true)
  expect(metadata).toHaveBeenCalledOnce()
  expect(write).toHaveBeenCalledOnce()
  expect(getSaveStatus(info.id).phase).toBe('synced')
  expect(getSaveStatus(info.id).revision).toBe(info.drive?.savedRevision)
})

it.each([false, true])(
  'only reports a size failure in sync when keeping the clean cache (offlineAvailable=%s)',
  async (offlineAvailable) => {
    info.drive!.offlineAvailable = offlineAvailable
    info.drive!.savedRevision = await snapshotRevision(
      await captureRevisionSnapshot(info.name, local),
    )
    const error = new PackageSizeError()
    read.mockRejectedValueOnce(error)
    if (offlineAvailable) {
      await start()
      expect(toast.error).toHaveBeenCalledExactlyOnceWith(error.message, {
        id: `drive-sync:${info.id}`,
      })
    } else {
      await expect(start()).rejects.toBe(error)
      expect(toast.error).not.toHaveBeenCalled()
    }
  },
)

it('checks the merged Yjs size without an asset repository', async () => {
  unsubscribeAssets()
  await start()
  packageLimits.packageBytes = 2400
  local.getText('root').insert(0, 'a'.repeat(1200))
  remote.getText('root').insert(0, 'b'.repeat(1200))
  const before = encodeStateAsUpdate(local)
  const latest = version('"peer"')
  metadata.mockResolvedValue(latest)
  read.mockResolvedValue({
    ...latest,
    content: await packageBytes(remote, []),
  })
  await session.sync(true)
  expect(encodeStateAsUpdate(local)).toEqual(before)
  expect(getSaveStatus(info.id)).toMatchObject({
    phase: 'error',
    error: expect.stringContaining('size limit'),
  })
  expect(write).not.toHaveBeenCalled()
})

it('rejects an oversized Drive union before importing assets or applying remote changes and stops retries', async () => {
  await start()
  const own = await assetRecord('a'.repeat(5000))
  records.set(own.descriptor.id, own)
  local.getMap('settings').set('local', true)
  const incoming = await assetRecord('b'.repeat(5000))
  remote.getMap('settings').set('remote', true)
  const latest = version('"peer"')
  metadata.mockResolvedValue(latest)
  read.mockResolvedValue({
    ...latest,
    content: await packageBytes(remote, [incoming]),
  })
  packageLimits.packageBytes = 9000
  await session.sync(true)
  expect(getSaveStatus(info.id)).toMatchObject({
    phase: 'error',
    error: expect.stringContaining('size limit'),
  })
  expect(local.getMap('settings').toJSON()).toEqual({ local: true })
  expect([...records.keys()]).toEqual([own.descriptor.id])
  expect(info.drive?.dirty).toBe(true)
  await expect(packageBytes(local, [own])).resolves.toBeDefined()
  window.dispatchEvent(new Event('focus'))
  await vi.advanceTimersByTimeAsync(600_000)
  expect(toast.error).toHaveBeenCalledOnce()
  expect(metadata).toHaveBeenCalledOnce()
  expect(read).toHaveBeenCalledTimes(2)
  expect(write).not.toHaveBeenCalled()
})

it('pauses automatic saves for an oversized live update and resumes on the next edit', async () => {
  await start()
  packageLimits.packageBytes = 2000
  remote.getText('root').insert(0, 'x'.repeat(3000))
  applyUpdate(local, encodeStateAsUpdate(remote))
  await session.sync()
  expect(getSaveStatus(info.id)).toMatchObject({
    phase: 'error',
    error: expect.stringContaining('size limit'),
  })
  expect(info.drive?.dirty).toBe(true)
  await vi.advanceTimersByTimeAsync(600_000)
  expect(toast.error).toHaveBeenCalledOnce()
  expect(metadata).not.toHaveBeenCalled()
  expect(write).not.toHaveBeenCalled()
  local.getText('root').delete(0, 3000)
  await vi.advanceTimersByTimeAsync(3000)
  await session.sync()
  expect(write).toHaveBeenCalledOnce()
  expect(getSaveStatus(info.id).phase).toBe('synced')
})

it('does not block a newer edit when an older oversized snapshot fails', async () => {
  await start()
  packageLimits.packageBytes = 2000
  local.getText('root').insert(0, 'x'.repeat(3000))
  vi.spyOn(repository, 'list').mockImplementationOnce(async () => {
    local.getText('root').delete(0, 3000)
    return []
  })
  await session.sync()
  expect(toast.error).not.toHaveBeenCalled()
  expect(write).toHaveBeenCalledOnce()
  expect(getSaveStatus(info.id).phase).toBe('synced')
})
