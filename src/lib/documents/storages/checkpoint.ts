import { applyUpdate, Doc, encodeStateAsUpdate } from 'yjs'
import { openAssetRepository } from '../assets'
import { snapshotRevision } from '../package'
import type { DocumentInfo } from '../storage'
import { attachDocumentAssets, captureRevisionSnapshot } from '../working'

export function documentDatabaseName(id: string) {
  return `concept-document:${id}`
}

// Opening y-indexeddb would append an update, and its whenSynced promise
// doesn't reject if decoding an existing update fails.
async function readUpdates(id: string) {
  const db = await new Promise<IDBDatabase | undefined>((resolve, reject) => {
    const request = indexedDB.open(documentDatabaseName(id))
    request.onupgradeneeded = () => {
      request.transaction!.abort()
      resolve(undefined)
    }
    request.onerror = () => reject(request.error)
    request.onsuccess = () => resolve(request.result)
  })
  if (!db) return
  try {
    return await new Promise<Uint8Array[]>((resolve, reject) => {
      const transaction = db.transaction('updates', 'readonly')
      const request = transaction.objectStore('updates').getAll()
      transaction.oncomplete = () => resolve(request.result)
      transaction.onabort = () => reject(transaction.error)
    })
  } finally {
    db.close()
  }
}

export async function inspectCheckpoint(document: DocumentInfo) {
  const updates = await readUpdates(document.id)
  if (!updates) return 'missing'
  const doc = new Doc()
  const assets = openAssetRepository(document.id)
  const detachAssets = attachDocumentAssets(doc, assets)
  try {
    for (const update of updates) applyUpdate(doc, update)
    if (encodeStateAsUpdate(doc).byteLength === 2) return 'empty'
    if (
      !document.drive?.savedRevision ||
      document.recoveryMissingAssets?.length
    )
      return 'unverified'
    const name =
      doc.getMap<string>('metadata').get('name')?.trim() || document.name
    const revision = await snapshotRevision(
      await captureRevisionSnapshot(name, doc),
    )
    return revision === document.drive.savedRevision ? 'clean' : 'unverified'
  } finally {
    detachAssets()
    assets.close()
    doc.destroy()
  }
}
