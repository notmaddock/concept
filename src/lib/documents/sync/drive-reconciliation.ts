import { applyUpdate, Doc, encodeStateAsUpdate } from 'yjs'
import {
  assertPackageFits,
  PackageSizeError,
  snapshotRevision,
  writePackage,
} from '../package'
import {
  captureSnapshot,
  documentAssets,
  IncompleteAssetsError,
} from '../working'
import type { AssetDescriptor } from '../assets'
import { readConcept } from '../concept-file'
import type { DocumentInfo } from '../storage'
import { GoogleDriveAuthError, getGoogleDriveAccountId } from '../drive/auth'
import {
  DriveError,
  getFileMetadata,
  isDriveFileReadOnly,
  readConceptFile,
  updateConceptFile,
} from '../drive/api'
import type { DriveFileVersion } from '../drive/api'
import { capabilitiesFromDrive } from '../realtime/capabilities'
import type { DocumentCapabilities } from '../realtime/capabilities'
import type { PublicationHint } from '../publication'
import { documentName } from './persistence'
import type { SaveStatus } from './save-status'

export interface DriveReconcilerOptions {
  doc: Doc
  info: DocumentInfo
  signal: AbortSignal
  isStopped: () => boolean
  isReadOnly: () => boolean
  getVersion: () => number
  getDirty: () => boolean
  setDirty: (dirty: boolean) => void
  differsFrom: (revision: string) => Promise<boolean>
  flush: () => Promise<void>
  persistMetadata: (
    drive?: Partial<NonNullable<DocumentInfo['drive']>>,
  ) => Promise<DocumentInfo>
  publish: (phase: SaveStatus['phase'], error?: string) => void
  getStatus: () => SaveStatus
  setStatus: (status: SaveStatus) => void
  publishSyncState: () => void
  sendCapabilities: (capabilities: DocumentCapabilities) => void
  notifyPublication: () => void
  publishPublication: (hint: PublicationHint) => void
  setWaitingForAssets: (waiting: boolean) => void
  resetRetry: () => void
  initialEtag?: string
  initialRemoteFilename?: string
}

export interface DriveReconciler {
  readonly etag: string | undefined
  readonly acknowledged: string | undefined
  readonly remoteFilename: string | undefined
  setEtag: (etag: string | undefined) => void
  download: (initial?: DriveFileVersion) => Promise<void>
  run: (checkRemote: boolean) => Promise<void>
}

export function createDriveReconciler(
  options: DriveReconcilerOptions,
): DriveReconciler {
  const {
    doc,
    info,
    signal,
    isStopped,
    isReadOnly,
    getVersion,
    getDirty,
    setDirty,
    differsFrom,
    flush,
    persistMetadata,
    publish,
    getStatus,
    setStatus,
    publishSyncState,
    sendCapabilities,
    notifyPublication,
    publishPublication,
    setWaitingForAssets,
    resetRetry,
  } = options

  let etag: string | undefined = options.initialEtag
  let acknowledged: string | undefined
  let remoteFilename: string | undefined = options.initialRemoteFilename

  const checkDriveAccount = () => {
    const accountId = info.drive?.accountId
    if (accountId && accountId !== getGoogleDriveAccountId())
      throw new GoogleDriveAuthError(
        'Reconnect the original Google Drive account.',
      )
  }

  const download = async (initial?: DriveFileVersion) => {
    checkDriveAccount()
    const remote = await readConceptFile(
      info.drive!.fileId,
      signal,
      initial,
      info.drive!.resourceKey,
    )
    sendCapabilities(capabilitiesFromDrive(remote.file.capabilities))
    if (isStopped()) return
    const parsed = await readConcept(
      typeof remote.content === 'string'
        ? new TextEncoder().encode(remote.content)
        : remote.content,
    )
    if (parsed.kind !== 'complete')
      throw new IncompleteAssetsError(parsed.missingAssets)
    const incoming = parsed.snapshot
    // Canonicalize the remote snapshot separately: local edits must never become
    // acknowledged merely because they were present when a download completed.
    const snapshot = new Doc()
    try {
      applyUpdate(snapshot, incoming.update)
      const embeddedName = incoming.name
      const remoteName = remote.file.name.replace(/\.concept$/i, '')
      const previousName = remoteFilename?.replace(/\.concept$/i, '')
      const mergedName = () => {
        const localName = documentName(doc, info.name)
        return previousName !== undefined &&
          localName !== previousName &&
          remoteName === previousName
          ? localName
          : remoteName
      }
      const checkMerge = (inventory: ReadonlyArray<AssetDescriptor>) => {
        // Check a disposable merge before either the new bytes or the remote
        // Yjs changes become part of the local working copy.
        const merged = new Doc()
        try {
          applyUpdate(merged, encodeStateAsUpdate(doc))
          applyUpdate(merged, incoming.update)
          const name = mergedName()
          const metadata = merged.getMap<string>('metadata')
          if (metadata.get('name') !== name) metadata.set('name', name)
          assertPackageFits(
            name,
            encodeStateAsUpdate(merged).byteLength,
            inventory,
          )
        } catch (error) {
          if (!(error instanceof PackageSizeError)) throw error
          etag = undefined
          throw new PackageSizeError(
            'Combining these changes would exceed the package size limit. Download your local changes and split the content into separate documents.',
          )
        } finally {
          merged.destroy()
        }
      }
      const repository = documentAssets(doc)
      if (repository) {
        await repository.importAssets(incoming.assets, signal, checkMerge)
      } else {
        checkMerge([])
      }
      if (isStopped()) return
      const name = mergedName()
      applyUpdate(doc, incoming.update)
      if (doc.getMap<string>('metadata').get('name') !== name) {
        doc.getMap<string>('metadata').set('name', name)
        snapshot.getMap<string>('metadata').set('name', name)
      }
      acknowledged = await snapshotRevision({
        ...incoming,
        name: documentName(snapshot, embeddedName),
        update: encodeStateAsUpdate(snapshot),
      })
      remoteFilename = remote.file.name
      etag = remote.etag
      const fileReadOnly = isDriveFileReadOnly(remote.file)
      if (fileReadOnly) {
        info.readOnly = true
        if (info.drive) info.drive.readOnly = true
      } else if (remote.file.capabilities?.canEdit === true) {
        info.readOnly = false
        if (info.drive) info.drive.readOnly = false
      }
      const generation = getVersion()
      setDirty(await differsFrom(acknowledged))
      setDirty(getDirty() || generation !== getVersion())
      const lastSyncedAt = getDirty() ? undefined : Date.now()
      const savedRevision = getDirty() ? undefined : acknowledged
      const updatedInfo = await persistMetadata(
        getDirty()
          ? undefined
          : {
              lastSyncedAt,
              savedRevision,
              readOnly: info.drive?.readOnly,
            },
      )
      setStatus({
        ...getStatus(),
        ...(lastSyncedAt === undefined ? {} : { lastSyncedAt }),
        remoteRevision: remote.file.headRevisionId ?? remote.file.version,
        offlineAvailable: updatedInfo.drive?.offlineAvailable,
        readOnly: isReadOnly(),
      })
      publishSyncState()
    } finally {
      snapshot.destroy()
    }
  }

  const run = async (checkRemote: boolean) => {
    checkDriveAccount()
    if (!info.drive) {
      // Local-only documents are handled by the coordinator.
      return
    }
    if (checkRemote || !etag) {
      const current =
        etag && acknowledged
          ? await getFileMetadata(
              info.drive.fileId,
              signal,
              info.drive.resourceKey,
            )
          : undefined
      if (current)
        sendCapabilities(capabilitiesFromDrive(current.file.capabilities))
      const permissionsChanged =
        current?.file.capabilities !== undefined &&
        isDriveFileReadOnly(current.file) !== isReadOnly()
      if (!current || current.etag !== etag || permissionsChanged) {
        publish('reconciling')
        await download(current)
      }
    }
    for (
      let attempt = 0;
      getDirty() && !isStopped() && !isReadOnly();
      attempt++
    ) {
      if (attempt === 5)
        throw new Error('Drive keeps changing. Try syncing again.')
      publish('saving')
      await flush()
      let snapshot
      let snapshotVersion = getVersion()
      try {
        snapshot = await captureSnapshot(documentName(doc, info.name), doc)
      } catch (error) {
        if (!(error instanceof IncompleteAssetsError)) throw error
        setWaitingForAssets(true)
        publish('reconciling')
        await download()
        snapshotVersion = getVersion()
        snapshot = await captureSnapshot(documentName(doc, info.name), doc)
      }
      if (isStopped()) return
      const revision = await snapshotRevision(snapshot)
      if (isStopped()) return
      if (revision === acknowledged) {
        if (getVersion() === snapshotVersion) {
          setDirty(false)
        } else {
          const generation = getVersion()
          setDirty(await differsFrom(revision))
          setDirty(getDirty() || generation !== getVersion())
        }
        if (getDirty()) continue
        break
      }
      try {
        const content = await writePackage(snapshot, { signal })
        if (isStopped()) return
        const name = snapshot.name
        const filename =
          name === remoteFilename?.replace(/\.concept$/i, '')
            ? remoteFilename
            : undefined
        checkDriveAccount()
        const remote = await updateConceptFile(
          info.drive.fileId,
          name,
          content,
          etag!,
          filename,
          signal,
          info.drive.resourceKey,
        )
        if (isStopped()) return
        etag = remote.etag
        remoteFilename = remote.file.name
        acknowledged = revision
        publishPublication({
          protocol: 1,
          storage: 'google-drive',
          fileId: info.drive.fileId,
          validator: remote.etag,
          revision,
        })
        notifyPublication()
        if (getVersion() === snapshotVersion) {
          setDirty(false)
        } else {
          const generation = getVersion()
          setDirty(await differsFrom(revision))
          setDirty(getDirty() || generation !== getVersion())
        }
        resetRetry()
        const lastSyncedAt = Date.now()
        const savedRevision = revision
        const remoteRevision = remote.file.headRevisionId ?? remote.file.version
        await persistMetadata({
          lastSyncedAt,
          savedRevision,
          revision: remoteRevision,
        })
        setStatus({
          ...getStatus(),
          lastSyncedAt,
          remoteRevision,
        })
        publishSyncState()
        return
      } catch (error) {
        if (
          error instanceof PackageSizeError &&
          snapshotVersion !== getVersion()
        )
          continue
        if (!(error instanceof DriveError) || error.status !== 412) throw error
        publish('reconciling')
        await download()
      }
    }
    if (!isStopped()) {
      await persistMetadata()
      publishSyncState()
    }
  }

  return {
    get etag() {
      return etag
    },
    get acknowledged() {
      return acknowledged
    },
    get remoteFilename() {
      return remoteFilename
    },
    setEtag: (value: string | undefined) => {
      etag = value
    },
    download,
    run,
  }
}
