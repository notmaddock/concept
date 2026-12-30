import 'fake-indexeddb/auto'
import { Blob as NodeBlob } from 'node:buffer'
import { IDBFactory } from 'fake-indexeddb'
import { Doc, encodeStateAsUpdate, UndoManager, XmlText } from 'yjs'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TestBroadcastChannel } from '#/test/broadcast-channel'
import { attachDocumentAssets, captureSnapshot } from './working'
import { packageLimits } from './limits'
import { PackageSizeError, readPackage, writePackage } from './package'
import { collectReferences } from './references'
import { describeAsset, openAssetRepository } from './assets'
import type { AssetRepository } from './assets'
import {
  createAssetObjectUrl,
  createDocumentAssetResolver,
  insertDocumentAsset,
  insertDocumentAssets,
} from './asset-session'
import type { DocumentAssetResolver } from './asset-session'

const defaultBytes = packageLimits.packageBytes
let doc: Doc
let repository: AssetRepository
let resolver: DocumentAssetResolver | undefined

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory())
  vi.stubGlobal('Blob', NodeBlob)
  vi.stubGlobal('BroadcastChannel', TestBroadcastChannel)
  doc = new Doc()
  repository = openAssetRepository('document')
  attachDocumentAssets(doc, repository)
})

afterEach(() => {
  packageLimits.packageBytes = defaultBytes
  resolver?.close()
  resolver = undefined
  repository.close()
  doc.destroy()
  expect(TestBroadcastChannel.channels.size).toBe(0)
  vi.unstubAllGlobals()
})

function insertionOptions() {
  return {
    doc,
    blob: new Blob(['asset bytes']),
    canEdit: () => true,
    insert: vi.fn(),
    flush: vi.fn(async () => {}),
    requestSave: vi.fn(),
  }
}

it('persists bytes before the content transaction, then flushes and requests urgent publication', async () => {
  const options = insertionOptions()
  let committed = false
  const stop = repository.subscribe(() => {
    committed = true
  })
  options.insert.mockImplementation((descriptor) => {
    expect(committed).toBe(true)
    doc.getMap('references').set('asset', descriptor.id)
  })
  const descriptor = await insertDocumentAsset(options)
  expect(await (await repository.get(descriptor.id))?.text()).toBe(
    'asset bytes',
  )
  expect(doc.getMap('references').get('asset')).toBe(descriptor.id)
  expect(options.flush).toHaveBeenCalledOnce()
  expect(options.requestSave).toHaveBeenCalledOnce()
  expect(options.insert.mock.invocationCallOrder[0]).toBeLessThan(
    options.flush.mock.invocationCallOrder[0],
  )
  expect(options.flush.mock.invocationCallOrder[0]).toBeLessThan(
    options.requestSave.mock.invocationCallOrder[0],
  )
  stop()
})

it('does not insert a dangling local reference when persistence fails', async () => {
  repository.close()
  const options = insertionOptions()
  await expect(insertDocumentAsset(options)).rejects.toThrow('closed')
  expect(options.insert).not.toHaveBeenCalled()
  expect(options.requestSave).not.toHaveBeenCalled()
})

it('rejects an empty batch when the asset session has closed', async () => {
  repository.close()
  const options = insertionOptions()
  await expect(
    insertDocumentAssets({ ...options, blobs: [] }),
  ).rejects.toMatchObject({ code: 'closed' })
  expect(options.insert).not.toHaveBeenCalled()
  expect(options.flush).not.toHaveBeenCalled()
  expect(options.requestSave).not.toHaveBeenCalled()
})

it('rechecks cancellation, permission and editor lifetime after the durable put', async () => {
  for (const reason of ['cancel', 'permission', 'closed'] as const) {
    const controller = new AbortController()
    let canEdit = true
    let alive = true
    const stop = repository.subscribe(() => {
      if (reason === 'cancel') controller.abort()
      if (reason === 'permission') canEdit = false
      if (reason === 'closed') alive = false
    })
    const options = {
      ...insertionOptions(),
      blob: new Blob([reason]),
      signal: controller.signal,
      canEdit: () => canEdit,
      isAlive: () => alive,
    }
    await expect(insertDocumentAsset(options)).rejects.toThrow()
    expect(options.insert).not.toHaveBeenCalled()
    expect(options.requestSave).not.toHaveBeenCalled()
    stop()
  }
  expect(await repository.list()).toHaveLength(3)
})

it('rejects an already destroyed editor before writing bytes', async () => {
  doc.destroy()
  const options = insertionOptions()
  await expect(insertDocumentAsset(options)).rejects.toMatchObject({
    code: 'closed',
  })
  expect(await repository.list()).toEqual([])
})

it('resolves several missing hashes through one document reconciliation without content edits', async () => {
  const one = new Blob(['one'])
  const two = new Blob(['two'])
  const first = await describeAsset(one)
  const second = await describeAsset(two)
  let release: () => void = () => {}
  const uploaded = new Promise<void>((resolve) => {
    release = resolve
  })
  const recover = vi.fn(async () => {
    await uploaded
    await repository.importAssets([
      { descriptor: first, blob: one },
      { descriptor: second, blob: two },
    ])
  })
  const onUpdate = vi.fn()
  doc.on('update', onUpdate)
  resolver = createDocumentAssetResolver({ repository, recover })
  const pending = Promise.all([
    resolver.resolve(first.id),
    resolver.resolve(second.id),
  ])
  await vi.waitFor(() => expect(recover).toHaveBeenCalledOnce())
  release()
  expect(await pending).toMatchObject([
    { state: 'available' },
    { state: 'available' },
  ])
  expect(recover).toHaveBeenCalledOnce()
  expect(onUpdate).not.toHaveBeenCalled()
})

it('retries a missing hash and observes a late local arrival independently of Yjs', async () => {
  const blob = new Blob(['late'])
  const descriptor = await describeAsset(blob)
  const recover = vi.fn(async () => {})
  resolver = createDocumentAssetResolver({ repository, recover })
  expect(await resolver.resolve(descriptor.id)).toEqual({
    state: 'unavailable',
    cause: { kind: 'missing' },
  })
  await resolver.retry()
  expect(recover).toHaveBeenCalledTimes(2)
  const listener = vi.fn()
  const stop = resolver.subscribe(descriptor.id, listener)
  await repository.put(blob)
  await vi.waitFor(() =>
    expect(resolver!.getState(descriptor.id)).toMatchObject({
      state: 'available',
    }),
  )
  expect(listener).toHaveBeenCalledWith(
    expect.objectContaining({ state: 'available' }),
  )
  stop()
})

it('retains typed retrieval causes and cancels late completions when the resolver closes', async () => {
  const descriptor = await describeAsset(new Blob(['missing']))
  const failure = new Error('No permission')
  resolver = createDocumentAssetResolver({
    repository,
    recover: async () => {
      throw failure
    },
    classifyFailure: (error) => ({ kind: 'permission', error }),
  })
  expect(await resolver.resolve(descriptor.id)).toEqual({
    state: 'unavailable',
    cause: { kind: 'permission', error: failure },
  })
  resolver.close()
  const listener = vi.fn()
  resolver.subscribe(descriptor.id, listener)
  await repository.put(new Blob(['missing']))
  expect(listener).not.toHaveBeenCalled()
  expect(await resolver.resolve(descriptor.id)).toMatchObject({
    state: 'unavailable',
    cause: { kind: 'cancelled' },
  })
})

it('revokes view-only object URLs exactly once', () => {
  const create = vi.fn(() => 'blob:view-resource')
  const revoke = vi.fn()
  vi.stubGlobal('URL', { createObjectURL: create, revokeObjectURL: revoke })
  const resource = createAssetObjectUrl(new Blob(['view']))
  expect(resource.url).toBe('blob:view-resource')
  resource.dispose()
  resource.dispose()
  expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:view-resource')
})

it('coalesces concurrent missing requests even when a remote check completes immediately', async () => {
  const first = await describeAsset(new Blob(['one']))
  const second = await describeAsset(new Blob(['two']))
  const recover = vi.fn(async () => {})
  resolver = createDocumentAssetResolver({ repository, recover })
  await Promise.all([resolver.resolve(first.id), resolver.resolve(second.id)])
  expect(recover).toHaveBeenCalledOnce()
})

it('rejects a reference when the storage session closes after bytes commit while its Doc stays alive', async () => {
  const stop = repository.subscribe(() => repository.close())
  const options = insertionOptions()
  await expect(insertDocumentAsset(options)).rejects.toMatchObject({
    code: 'closed',
  })
  expect(doc.isDestroyed).toBe(false)
  expect(repository.closed).toBe(true)
  expect(options.insert).not.toHaveBeenCalled()
  expect(options.requestSave).not.toHaveBeenCalled()
  stop()
})

it('rejects insertion into a replaced repository session after the original durable commit', async () => {
  const replacement = openAssetRepository('replacement')
  const stop = repository.subscribe(() =>
    attachDocumentAssets(doc, replacement),
  )
  const options = insertionOptions()
  try {
    await expect(insertDocumentAsset(options)).rejects.toMatchObject({
      code: 'closed',
    })
    expect(repository.closed).toBe(false)
    expect(options.insert).not.toHaveBeenCalled()
    expect(options.requestSave).not.toHaveBeenCalled()
  } finally {
    stop()
    replacement.close()
  }
})

it('stores a complete batch before its one commit and reports post-commit durability failure', async () => {
  const committed: string[] = []
  const save = vi.fn()
  const outcome = await insertDocumentAssets({
    doc,
    blobs: [new Blob(['one']), new Blob(['two'])],
    canEdit: () => true,
    insert: (descriptors) => {
      expect(descriptors).toHaveLength(2)
      descriptors.forEach((descriptor) => committed.push(descriptor.id))
      doc.getMap('references').set('assets', committed)
    },
    flush: async () => {
      throw new Error('disk unavailable')
    },
    requestSave: save,
  })
  expect(outcome.status).toBe('durability-failed')
  expect(committed).toHaveLength(2)
  for (const descriptor of outcome.descriptors)
    expect(await repository.get(descriptor.id)).toBeDefined()
  expect(save).toHaveBeenCalledOnce()
  expect(doc.getMap('references').get('assets')).toEqual(committed)
})

it('leaves the document unchanged when storing a later batch member fails', async () => {
  const unreadable = new Blob(['two'])
  vi.spyOn(unreadable, 'arrayBuffer').mockRejectedValue(new Error('quota'))
  const insert = vi.fn()
  await expect(
    insertDocumentAssets({
      doc,
      blobs: [new Blob(['one']), unreadable],
      canEdit: () => true,
      insert,
      flush: async () => {},
      requestSave: vi.fn(),
    }),
  ).rejects.toThrow('quota')
  expect(await repository.list()).toEqual([])
  expect(insert).not.toHaveBeenCalled()
})

it(
  'rejects a second 54 MiB batch before storing any bytes and still exports the first batch',
  { timeout: 60000 },
  async () => {
    doc.get('root', XmlText).insert(0, 'Images')
    const padding = new Blob([new Uint8Array(18 * 1024 * 1024 - 1)])
    const batch = (ids: string[]) => ids.map((id) => new Blob([id, padding]))
    const options = insertionOptions()
    options.insert.mockImplementation(() =>
      doc.get('root', XmlText).insert(0, 'batch'),
    )
    await insertDocumentAssets({ ...options, blobs: batch(['1', '2', '3']) })
    const retained = await repository.list()
    const update = encodeStateAsUpdate(doc)
    expect(retained).toHaveLength(3)
    const notify = vi.fn()
    repository.subscribe(notify)
    await expect(
      insertDocumentAssets({ ...options, blobs: batch(['4', '5', '6']) }),
    ).rejects.toBeInstanceOf(PackageSizeError)
    expect(options.insert).toHaveBeenCalledOnce()
    expect(options.requestSave).toHaveBeenCalledOnce()
    expect(notify).not.toHaveBeenCalled()
    expect(await repository.list()).toEqual(retained)
    expect(encodeStateAsUpdate(doc)).toEqual(update)
    const bytes = await writePackage(await captureSnapshot('Images', doc))
    expect(bytes.length).toBeGreaterThan(54 * 1024 * 1024)
    expect(bytes.length).toBeLessThanOrEqual(packageLimits.packageBytes)
  },
)

it('counts unique bytes across and within batches while returning every reference in order', async () => {
  packageLimits.packageBytes = 16_000
  const a = new Blob(['a'.repeat(5000)])
  const b = new Blob(['b'.repeat(5000)])
  const first = await insertDocumentAsset({ ...insertionOptions(), blob: a })
  const second = await describeAsset(b)
  const options = insertionOptions()
  await insertDocumentAssets({ ...options, blobs: [b, a, b, a] })
  expect(options.insert).toHaveBeenCalledWith([second, first, second, first])
  expect(await repository.list()).toHaveLength(2)
})

it('serializes competing admissions against the retained inventory', async () => {
  packageLimits.packageBytes = 10_000
  const results = await Promise.allSettled(
    ['a', 'b'].map((value) =>
      insertDocumentAsset({
        ...insertionOptions(),
        blob: new Blob([value.repeat(6000)]),
      }),
    ),
  )
  expect(results.map((result) => result.status).sort()).toEqual([
    'fulfilled',
    'rejected',
  ])
  expect(await repository.list()).toHaveLength(1)
})

it('keeps replacement and undo assets in the original while compact copies only include current references', async () => {
  const image = new XmlText()
  image.setAttribute('__type', 'image')
  image.setAttribute('__imageVersion', 1)
  const root = doc.get('root', XmlText)
  root.insertEmbed(0, image)
  const replace = (value: string) =>
    insertDocumentAsset({
      ...insertionOptions(),
      blob: new Blob([value.repeat(5000)]),
      insert: ({ id }) =>
        image.setAttribute('__source', {
          assetId: id,
          intrinsicWidth: 10,
          intrinsicHeight: 10,
        }),
    })
  const first = await replace('a')
  const undo = new UndoManager(root)
  const second = await replace('b')
  expect((await captureSnapshot('Test', doc)).assets).toHaveLength(2)
  packageLimits.packageBytes = 8500
  await expect(replace('c')).rejects.toBeInstanceOf(PackageSizeError)
  await expect(
    writePackage(await captureSnapshot('Test', doc)),
  ).rejects.toBeInstanceOf(PackageSizeError)
  const compact = await readPackage(
    await writePackage(await captureSnapshot('Test', doc, 'referenced')),
  )
  expect(compact).toMatchObject({
    kind: 'complete',
    snapshot: { assets: [{ descriptor: second }] },
  })
  undo.undo()
  expect([...collectReferences(encodeStateAsUpdate(doc))]).toEqual([first.id])
  expect(await repository.get(first.id)).toBeDefined()
  expect(await repository.get(second.id)).toBeDefined()
  expect(await repository.list()).toHaveLength(2)
  undo.destroy()
})
