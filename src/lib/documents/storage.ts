import type { AssetId } from './assets'
import type { Doc } from 'yjs'

export interface DocumentInfo {
  id: string
  name: string
  updatedAt: number
  readOnly?: boolean
  recoveryMissingAssets?: AssetId[]
  importing?: boolean
  drive?: {
    fileId: string
    accountId?: string
    offlineAvailable: boolean
    dirty?: boolean
    etag?: string
    revision?: string
    lastSyncedAt?: number
    savedRevision?: string
    remoteFilename?: string
    readOnly?: boolean
    resourceKey?: string
  }
}

export interface DocumentPersistence {
  whenSynced: Promise<unknown>
  flush?: () => Promise<void>
  destroy: () => Promise<void>
}

export type SingleDocumentChange =
  { type: 'upsert'; document: DocumentInfo } | { type: 'delete'; id: string }

export type DocumentChange =
  SingleDocumentChange | { type: 'batch'; changes: Array<SingleDocumentChange> }

export interface DocumentStorage {
  subscribe: (listener: (change: DocumentChange) => void) => () => void
  list: () => Promise<Array<DocumentInfo>>
  get: (id: string, resourceKey?: string) => Promise<DocumentInfo | undefined>
  create: () => Promise<DocumentInfo>
  rename: (id: string, name: string) => Promise<DocumentInfo>
  delete: (id: string) => Promise<void>
  open: (id: string, doc: Doc) => DocumentPersistence
}

export { localDocumentStorage } from './storages/local'
