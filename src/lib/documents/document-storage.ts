import {
  withAvailableDriveCopyLocks,
  withDriveCopyLock,
} from './lifecycle-lock'
import { openPublicationTransport } from './publication'
import { Doc } from 'yjs'
import { downloadConcept } from './concept-file'
import { localDocumentStorage } from './storage'
import type {
  DocumentInfo,
  DocumentStorage,
  DocumentPersistence,
} from './storage'
import {
  clearSaveStatus,
  DocumentSync,
  documentName,
  documentSessions,
} from './sync'
import {
  DriveError,
  getFileMetadata,
  isDriveFileReadOnly,
  listConceptFiles,
  trashConceptFile,
} from './drive/api'
import { assertDriveAccount, matchesDriveAccount } from './drive/account'
import { disconnectGoogleDrive, getGoogleDriveAccountId } from './drive/auth'
import { createRealtimeProvider } from './realtime/factory'
import { normalizeDocumentName } from './limits'

const driveEditors = new Map<string, Set<DocumentPersistence>>()

export async function disconnectDriveDocuments() {
  const accountId = getGoogleDriveAccountId()
  if (!accountId)
    throw new Error('Reconnect Google Drive to verify the current account.')
  const documents = (await localDocumentStorage.list()).filter(
    (document) => document.drive && matchesDriveAccount(document, accountId),
  )
  // Only close editors included in the flush. A later open must keep its lock.
  const editors = new Map(
    [...driveEditors].map(([id, sessions]) => [id, [...sessions]]),
  )
  await Promise.all(
    documents.map(({ id }) =>
      localDocumentStorage.flushDriveDocument(id, accountId),
    ),
  )
  if (getGoogleDriveAccountId() !== accountId)
    throw new Error('Google Drive account changed. Try again.')
  await disconnectGoogleDrive()
  let cleanupFailed = false
  for (const { id } of documents) {
    try {
      await Promise.all(
        (editors.get(id) ?? []).map((editor) => editor.destroy()),
      )
      await localDocumentStorage.clearDriveCopy(id, accountId)
    } catch {
      cleanupFailed = true
      await localDocumentStorage.retainDriveCopy(id, accountId).catch(() => {})
    }
  }
  return { cleanupFailed }
}

export async function refreshDriveDocuments() {
  const files = await listConceptFiles()
  const accountId = getGoogleDriveAccountId()
  const descriptors = files.map((file) => {
    const id = `G${file.id}`
    const isReadOnly = isDriveFileReadOnly(file)
    const initial: DocumentInfo = {
      id,
      name: file.name.replace(/\.concept$/i, ''),
      updatedAt: Date.parse(file.modifiedTime ?? '') || Date.now(),
      readOnly: isReadOnly,
      drive: {
        fileId: file.id,
        accountId,
        offlineAvailable: false,
        readOnly: isReadOnly,
      },
    }
    return {
      id,
      initial,
      update: (current: DocumentInfo): DocumentInfo => {
        if (!matchesDriveAccount(current, accountId)) return current
        return {
          ...current,
          importing:
            current.drive?.fileId === file.id ? undefined : current.importing,
          readOnly: isReadOnly,
          drive: current.drive
            ? { ...current.drive, readOnly: isReadOnly }
            : undefined,
          name: current.drive?.dirty ? current.name : initial.name,
          updatedAt: current.drive?.dirty
            ? current.updatedAt
            : initial.updatedAt,
        }
      },
    }
  })
  await withAvailableDriveCopyLocks(
    descriptors.map((descriptor) => descriptor.id),
    async (held) => {
      const heldIds = new Set(held)
      await localDocumentStorage.patchMany(
        descriptors.filter((descriptor) => heldIds.has(descriptor.id)),
      )
    },
  )
  return new Set(files.map((file) => `G${file.id}`))
}

async function ensureDocument(id: string, resourceKey?: string) {
  const existing = await localDocumentStorage.get(id)
  if (existing) assertDriveAccount(existing, getGoogleDriveAccountId())
  const staged =
    existing?.importing && existing.drive && id === `G${existing.drive.fileId}`
  if (existing && !staged) {
    if (resourceKey && existing.drive?.resourceKey !== resourceKey)
      return localDocumentStorage.patch(id, (current) => ({
        ...current,
        drive: current.drive ? { ...current.drive, resourceKey } : undefined,
      }))
    return existing
  }
  if (!id.startsWith('G')) return existing
  const { file } = await getFileMetadata(
    id.slice(1),
    undefined,
    resourceKey ?? existing?.drive?.resourceKey,
  )
  const isReadOnly = isDriveFileReadOnly(file)
  const info = {
    id,
    name: file.name.replace(/\.concept$/i, ''),
    updatedAt: Date.parse(file.modifiedTime ?? '') || Date.now(),
    readOnly: isReadOnly,
    drive: {
      fileId: file.id,
      accountId: getGoogleDriveAccountId(),
      offlineAvailable: false,
      readOnly: isReadOnly,
      resourceKey,
    },
  }
  const registered = await withDriveCopyLock(id, () =>
    localDocumentStorage.patch(
      id,
      (current) => {
        if (current.drive?.fileId !== file.id) return current
        return {
          ...current,
          importing: undefined,
          drive: resourceKey
            ? { ...current.drive, resourceKey }
            : current.drive,
        }
      },
      info,
    ),
  )
  assertDriveAccount(registered, getGoogleDriveAccountId())
  return registered
}

export const documentStorage: DocumentStorage = {
  ...localDocumentStorage,
  get: ensureDocument,
  async rename(id, name) {
    const normalized = normalizeDocumentName(name)
    if (normalized === undefined) throw new Error('Invalid document name')
    const info = await ensureDocument(id)
    const active = documentSessions.get(id)
    if (info?.readOnly || info?.drive?.readOnly || active?.isReadOnly) {
      throw new Error('This document is view-only and cannot be renamed.')
    }
    if (active) {
      active.doc.getMap<string>('metadata').set('name', normalized)
      return localDocumentStorage.rename(
        id,
        documentName(active.doc, normalized),
      )
    }
    if (!info?.drive) return localDocumentStorage.rename(id, normalized)
    const doc = new Doc()
    const session = openDocumentSession(id, doc, true)
    try {
      await session.whenSynced
      if (session.isReadOnly)
        throw new Error('This document is view-only and cannot be renamed.')
      doc.getMap<string>('metadata').set('name', normalized)
      await session.flush()
      await session.sync()
      return await localDocumentStorage.rename(
        id,
        documentName(doc, normalized),
      )
    } finally {
      await session.destroy()
      doc.destroy()
    }
  },
  async delete(id) {
    const info = await localDocumentStorage.get(id)
    if (info) assertDriveAccount(info, getGoogleDriveAccountId())
    if (info?.drive && !info.readOnly && !info.drive.readOnly) {
      try {
        await trashConceptFile(info.drive.fileId, info.drive.resourceKey)
      } catch (error) {
        if (
          !(error instanceof DriveError && error.status === 404) &&
          !(
            typeof error === 'object' &&
            error !== null &&
            'status' in error &&
            error.status === 404
          )
        ) {
          throw error
        }
      }
    }
    await documentSessions.get(id)?.stop()
    await localDocumentStorage.delete(id)
    clearSaveStatus(id)
  },
  open: openDocumentSession,
}

function openDocumentSession(id: string, doc: Doc, background = false) {
  let local: (DocumentPersistence & { contentLock?: Promise<void> }) | undefined
  let sync: DocumentSync | undefined
  let closed = false
  let closing: Promise<void> | undefined
  let contentLock: Promise<void> | undefined
  const isClosed = () => closed
  const whenSynced = (async () => {
    const info = await ensureDocument(id)
    if (!info || isClosed()) throw new Error('Document not found')
    local = localDocumentStorage.open(id, doc)
    contentLock = local.contentLock
    await local.whenSynced
    if (isClosed()) return
    const createRealtime =
      info.drive && !background
        ? () =>
            createRealtimeProvider({
              storage: 'google-drive',
              fileId: info.drive!.fileId,
            })
        : undefined
    sync = new DocumentSync(
      info,
      doc,
      local,
      info.drive ? openPublicationTransport(info.drive.fileId) : undefined,
      background,
      undefined,
      createRealtime,
    )
    await sync.start()
  })()
  const session = {
    whenSynced,
    get isReadOnly() {
      return sync?.isReadOnly ?? false
    },
    sync: () => sync?.sync() ?? Promise.resolve(),
    async setOfflineAvailable(value: boolean) {
      await whenSynced
      if (!sync)
        throw new Error('Could not prepare this document for offline use.')
      await sync.setOfflineAvailable(value)
    },
    async flush() {
      await whenSynced
      await local?.flush?.()
    },
    destroy(): Promise<void> {
      if (closing) return closing
      closed = true
      const stopping = sync?.stop()
      closing = (async () => {
        try {
          await whenSynced.catch(() => {})
          await stopping
        } finally {
          await local?.destroy()
          await contentLock
        }
        await localDocumentStorage.clearContent(id)
      })().finally(() => {
        const sessions = driveEditors.get(id)
        sessions?.delete(session)
        if (sessions && sessions.size === 0) driveEditors.delete(id)
      })
      return closing
    },
  }
  if (!background && id.startsWith('G')) {
    const sessions = driveEditors.get(id) ?? new Set<DocumentPersistence>()
    sessions.add(session)
    driveEditors.set(id, sessions)
  }
  return session
}

export async function downloadDocumentRecoveryCopy(id: string) {
  const info = await localDocumentStorage.get(id)
  if (!info) throw new Error('Document not found')
  const active = documentSessions.get(id)
  if (active) {
    await active.recoverAssets()
    await downloadConcept(documentName(active.doc, info.name), active.doc)
    return
  }
  const doc = new Doc()
  const session = localDocumentStorage.open(id, doc)
  try {
    await session.whenSynced
    await downloadConcept(info.name, doc)
  } finally {
    await session.destroy()
    doc.destroy()
  }
}

const offlineChanges = new Map<string, Promise<void>>()

export function setDocumentOfflineAvailable(id: string, value: boolean) {
  const previous = offlineChanges.get(id) ?? Promise.resolve()
  const changing = previous
    .catch(() => {})
    .then(async () => {
      const info = await ensureDocument(id)
      if (!info?.drive) return
      const active = documentSessions.get(id)
      if (active) {
        await active.setOfflineAvailable(value)
        return
      }
      if (!value) {
        await localDocumentStorage.patch(id, (current) => ({
          ...current,
          drive: current.drive
            ? { ...current.drive, offlineAvailable: false }
            : undefined,
        }))
        await localDocumentStorage.clearContent(id)
        return
      }
      const doc = new Doc()
      const session = openDocumentSession(id, doc, true)
      try {
        await session.setOfflineAvailable(true)
        await documentSessions.get(id)?.setOfflineAvailable(true)
      } finally {
        await session.destroy()
        doc.destroy()
      }
    })
  offlineChanges.set(id, changing)
  void changing
    .finally(() => {
      if (offlineChanges.get(id) === changing) offlineChanges.delete(id)
    })
    .catch(() => {})
  return changing
}
