import { applyUpdate, Doc, encodeStateAsUpdate } from 'yjs'
import { toast } from 'sonner'
import {
  assertPackageFits,
  PackageSizeError,
  snapshotRevision,
  writePackage,
  PackageValidationError,
} from './package'
import {
  captureSnapshot,
  captureRevisionSnapshot,
  documentAssets,
  IncompleteAssetsError,
} from './working'
import type { AssetDescriptor } from './assets'
import { assetRetryPolicy } from './limits'
import { collectReferences } from './references'
import { readConcept, decodeUpdate, parseConcept } from './concept-file'

import { assertDriveAccount } from './drive/account'
import { localDocumentStorage } from './storage'
import type { DocumentInfo, DocumentPersistence } from './storage'
import {
  GoogleDriveAuthError,
  getGoogleDriveAccountId,
  isGoogleDriveAuthError,
  isGoogleDriveConnected,
  prepareGoogleDriveAuth,
  subscribeGoogleDriveAuth,
} from './drive/auth'
import {
  DriveError,
  getFileMetadata,
  isDriveFileReadOnly,
  readConceptFile,
  updateConceptFile,
} from './drive/api'
import { createDocumentAssetResolver } from './asset-session'
import type { DocumentAssetResolver } from './asset-session'
import type { PublicationTransport } from './publication'
import type { DriveFileVersion } from './drive/api'
import { capabilitiesFromDrive } from './realtime/capabilities'
import { createListenerSet } from '#/lib/listener'
import {
  isLiveCollaborationEnabled,
  subscribeLiveCollaboration,
} from './realtime/preferences'
import type { RealtimeProvider, RealtimeState } from './realtime/realtime'

export const assetReconciliation = assetRetryPolicy

export const saveTiming = { idleMs: 3000, maxWaitMs: 60_000 }

const missingCheckDebounceMs = 1500

export interface SaveStatus {
  phase:
    | 'loading'
    | 'local'
    | 'synced'
    | 'pending'
    | 'saving'
    | 'reconciling'
    | 'offline'
    | 'auth-required'
    | 'error'
    | 'missing-assets'
  lastSyncedAt?: number
  etag?: string
  remoteRevision?: string
  revision?: string
  size?: number
  error?: string
  offlineAvailable?: boolean
  readOnly?: boolean
  realtime?: RealtimeState
}

const emptyStatus: SaveStatus = { phase: 'loading' }
const statuses = new Map<string, SaveStatus>()
const saveStatusListeners = createListenerSet()
export const documentSessions = new Map<string, DocumentSync>()
const realtimeProviders = new Map<string, RealtimeProvider>()
const realtimeProviderListeners = createListenerSet()
export const getRealtimeProvider = (id: string) => realtimeProviders.get(id)
export function subscribeRealtimeProviders(listener: () => void) {
  return realtimeProviderListeners.subscribe(listener)
}
function notifyRealtimeProviders() {
  realtimeProviderListeners.notify()
}
export const subscribeSaveStatus = (listener: () => void) =>
  saveStatusListeners.subscribe(listener)
export const getSaveStatus = (id: string) => statuses.get(id) ?? emptyStatus
export function setSaveStatus(id: string, status: SaveStatus) {
  statuses.set(id, status)
  saveStatusListeners.notify()
}
export function clearSaveStatus(id: string) {
  if (statuses.delete(id)) saveStatusListeners.notify()
}

const revisionMetadataRequests = new Set<string>()
export function setRevisionMetadataRequested(id: string, requested: boolean) {
  if (requested) revisionMetadataRequests.add(id)
  else revisionMetadataRequests.delete(id)
  documentSessions.get(id)?.setRevisionMetadataRequested(requested)
}

export function documentName(doc: Doc, fallback: string) {
  const name = doc.getMap<string>('metadata').get('name')
  return name?.trim() || fallback
}

export function mergeConcept(doc: Doc, content: string) {
  const file = parseConcept(content)
  applyUpdate(doc, decodeUpdate(file))
  return file.name
}

export class DocumentSync {
  assets?: DocumentAssetResolver
  private backgroundStatus: SaveStatus = { phase: 'loading' }
  private stopped = false
  private running?: Promise<void>
  private idle?: ReturnType<typeof setTimeout>
  private deadline?: ReturnType<typeof setTimeout>
  private version = 0
  private dirty = false
  private etag?: string
  private acknowledged?: string
  private remoteFilename?: string
  private retryCount = 0
  private sizeBlocked = false
  private metadataVersion = 0
  private revisionMetadataRequested = false
  private revisionMetadataCache?: {
    version: number
    revision: string
    size: number
  }
  private unsubscribePublication?: () => void
  private unsubscribeRealtime?: () => void
  private unsubscribeAssets?: () => void
  private missingTimer?: ReturnType<typeof setTimeout>
  private missingDebounce?: ReturnType<typeof setTimeout>
  private missingAttempts = 0
  private waitingForAssets = false
  private actionRecovery = 0
  private urgent = false
  private reconcileAgain = false
  private unsubscribeAuth?: () => void
  private unsubscribeLiveCollaboration?: () => void
  private realtimeProvider?: RealtimeProvider
  private realtimePending = false
  private readonly abort = new AbortController()
  private isStopped = () => this.stopped

  get isReadOnly() {
    return Boolean(this.info.readOnly || this.info.drive?.readOnly)
  }

  get realtime() {
    return this.realtimeProvider
  }

  constructor(
    readonly info: DocumentInfo,
    readonly doc: Doc,
    private persistence: DocumentPersistence,
    private publication?: PublicationTransport,
    private background = false,
    realtime?: RealtimeProvider,
    private readonly createRealtime?: () => Promise<
      RealtimeProvider | undefined
    >,
  ) {
    this.dirty = info.drive?.dirty ?? false
    this.etag = info.drive?.etag
    this.remoteFilename = info.drive?.remoteFilename
    this.realtimeProvider = realtime
    if (realtime && !background) {
      realtimeProviders.set(info.id, realtime)
      notifyRealtimeProviders()
    }
    this.setStatus({
      phase: 'loading',
      offlineAvailable: info.drive?.offlineAvailable,
      lastSyncedAt: info.drive?.lastSyncedAt,
      readOnly: this.isReadOnly,
    })
  }

  private get saveStatus() {
    return this.background ? this.backgroundStatus : getSaveStatus(this.info.id)
  }

  private setStatus(status: SaveStatus) {
    if (this.background) this.backgroundStatus = status
    else setSaveStatus(this.info.id, status)
  }

  private content() {
    return captureRevisionSnapshot(
      documentName(this.doc, this.info.name),
      this.doc,
    )
  }

  private async differsFrom(revision: string) {
    const generation = this.version
    const current = await snapshotRevision(await this.content())
    return generation !== this.version || current !== revision
  }

  private publish(phase: SaveStatus['phase'], error?: string) {
    if (this.isStopped()) return
    const requested = !this.background && this.revisionMetadataRequested
    const status: SaveStatus = {
      ...this.saveStatus,
      phase,
      error,
      etag: this.etag,
      readOnly: this.isReadOnly,
    }
    if (!requested) {
      status.revision = undefined
      status.size = undefined
    }
    this.setStatus(status)
    if (
      phase === 'loading' ||
      phase === 'saving' ||
      phase === 'pending' ||
      phase === 'reconciling'
    )
      return
    if (!requested) return
    void this.refreshRevisionMetadata()
  }

  setRevisionMetadataRequested(requested: boolean) {
    if (this.background) return
    if (this.revisionMetadataRequested === requested) return
    this.revisionMetadataRequested = requested
    ++this.metadataVersion
    if (requested) {
      void this.refreshRevisionMetadata()
    } else if (
      this.saveStatus.revision !== undefined ||
      this.saveStatus.size !== undefined
    ) {
      this.setStatus({
        ...this.saveStatus,
        revision: undefined,
        size: undefined,
      })
    }
  }

  private refreshRevisionMetadata() {
    if (this.background || this.isStopped()) return
    const phase = this.saveStatus.phase
    if (
      phase === 'loading' ||
      phase === 'saving' ||
      phase === 'pending' ||
      phase === 'reconciling'
    )
      return
    const cached = this.revisionMetadataCache
    if (
      cached &&
      this.version === cached.version &&
      this.saveStatus.revision === cached.revision &&
      this.saveStatus.size === cached.size
    )
      return
    const version = ++this.metadataVersion
    const docVersion = this.version
    return this.content()
      .then(async (snapshot) => ({
        snapshot,
        revision: await snapshotRevision(snapshot),
      }))
      .then(({ snapshot, revision }) => {
        if (this.stopped || version !== this.metadataVersion) return
        const size =
          snapshot.update.byteLength +
          snapshot.assets.reduce(
            (total, asset) => total + asset.descriptor.byteLength,
            0,
          )
        this.revisionMetadataCache = {
          version: docVersion,
          revision,
          size,
        }
        this.setStatus({
          ...this.saveStatus,
          size,
          revision,
        })
      })
      .catch(() => {})
  }

  async start() {
    if (this.info.drive) {
      if (this.info.drive.accountId && !getGoogleDriveAccountId()) {
        await prepareGoogleDriveAuth().catch(() => {})
        if (this.isStopped()) return
      }
      assertDriveAccount(this.info, getGoogleDriveAccountId())
      const hasCachedContent =
        this.doc.share.has('root') &&
        encodeStateAsUpdate(this.doc).byteLength > 2
      if (
        hasCachedContent &&
        (!this.info.drive.savedRevision ||
          (await snapshotRevision(await this.content())) !==
            this.info.drive.savedRevision)
      ) {
        this.dirty = true
        await this.persistMetadata()
      }
      try {
        await this.download()
      } catch (error) {
        const keepLocal =
          (this.info.drive.offlineAvailable || this.dirty) && hasCachedContent
        this.fail(error, error instanceof PackageSizeError && keepLocal)
        if (!keepLocal) throw error
      }
    } else if (
      this.doc.getMap<string>('metadata').get('name') !== this.info.name
    ) {
      this.doc.getMap<string>('metadata').set('name', this.info.name)
    }
    if (this.isStopped()) return
    const repository = documentAssets(this.doc)
    if (repository)
      this.assets = createDocumentAssetResolver({
        repository,
        recover: this.info.drive
          ? async () => {
              await this.sync(true)
              const status = this.saveStatus
              if (status.phase === 'auth-required')
                throw new GoogleDriveAuthError()
              if (status.phase === 'error' || status.phase === 'offline')
                throw new Error(
                  status.error ?? 'Could not retrieve document assets.',
                )
            }
          : undefined,
        classifyFailure: (error) => ({
          kind: isGoogleDriveAuthError(error)
            ? 'authentication'
            : error instanceof DriveError && error.status === 403
              ? 'permission'
              : error instanceof PackageValidationError
                ? 'corruption'
                : error instanceof Error && error.name === 'AbortError'
                  ? 'cancelled'
                  : !navigator.onLine
                    ? 'offline'
                    : 'unknown',
          error,
        }),
      })
    this.doc.on('update', this.changed)
    this.unsubscribeAssets = documentAssets(this.doc)?.subscribe(() => {
      if (this.isStopped()) return
      this.changed()
      this.requestUrgentSave()
    })
    this.unsubscribePublication = this.publication?.subscribe(() => {
      if (this.info.drive && isGoogleDriveConnected()) void this.sync(true)
    })
    if (this.info.drive && !this.background) {
      this.unsubscribeLiveCollaboration = subscribeLiveCollaboration(() => {
        void this.applyLiveCollaboration()
      })
      await this.applyLiveCollaboration()
    }
    document.addEventListener('visibilitychange', this.visibilityChanged)
    this.scheduleMissingCheck()
    if (this.info.drive)
      this.unsubscribeAuth = subscribeGoogleDriveAuth(() => {
        if (isGoogleDriveConnected()) this.check()
        else this.fail(new GoogleDriveAuthError(), false)
      })
    if (!this.info.drive) {
      await this.persistence.flush?.()
      this.publish('local')
    } else if (this.dirty && !this.isReadOnly) this.schedule()
    window.addEventListener('focus', this.check)
    window.addEventListener('online', this.check)
    if (!this.background) {
      documentSessions.set(this.info.id, this)
      this.setRevisionMetadataRequested(
        revisionMetadataRequests.has(this.info.id),
      )
    }
  }

  private changed = () => {
    ++this.version
    ++this.metadataVersion
    this.sizeBlocked = false
    if (this.isReadOnly) {
      this.scheduleMissingCheck()
      return
    }
    const wasDirty = this.dirty
    this.dirty = true
    if (!this.info.drive) {
      const version = this.version
      this.publish('saving')
      void this.persistence
        .flush?.()
        .then(() => {
          if (version === this.version) {
            this.dirty = false
            this.publish('local')
          }
        })
        .catch((error: unknown) => {
          if (version === this.version) this.fail(error)
        })
      return
    }
    const nextName = documentName(this.doc, this.info.name)
    if (!wasDirty || nextName !== this.info.name) {
      this.info.name = nextName
      void this.persistMetadata().catch((error: unknown) => this.fail(error))
    }
    if (!this.running) this.publish('pending')
    this.schedule()
    this.scheduleMissingCheck()
  }

  private async persistMetadata(
    drive?: Partial<NonNullable<DocumentInfo['drive']>>,
  ) {
    await this.persistence.flush?.()
    const nextName = documentName(this.doc, this.info.name)
    this.info.name = nextName
    return localDocumentStorage.patch(this.info.id, (current) => ({
      ...current,
      name: documentName(this.doc, current.name),
      updatedAt: Date.now(),
      readOnly: this.info.readOnly ?? current.readOnly,
      drive: current.drive
        ? {
            ...current.drive,
            dirty: this.dirty,
            etag: this.etag,
            remoteFilename: this.remoteFilename,
            readOnly: this.info.drive?.readOnly ?? current.drive.readOnly,
            ...drive,
          }
        : undefined,
    }))
  }

  private realtimeChanged() {
    const provider = this.realtimeProvider
    if (!provider) return
    const state = provider.getState()
    const wasRevoked = this.saveStatus.realtime?.status === 'revoked'
    const next: RealtimeState =
      state.status === 'disconnected' && !isLiveCollaborationEnabled()
        ? { ...state, status: 'disabled', peers: 0, collaborators: [] }
        : state
    this.setStatus({ ...this.saveStatus, realtime: next })
    if (state.status === 'revoked' && !wasRevoked)
      toast.error('Your access to this document changed on Google Drive.', {
        id: 'realtime-revoked:' + this.info.id,
      })
  }

  /**
   * Applies the live-collaboration preference to the transport. The provider
   * is created lazily so a document opened with collaboration off never loads
   * or connects the realtime channel until the user turns it on.
   */
  private async applyLiveCollaboration() {
    if (this.isStopped() || !this.info.drive || this.background) return
    if (
      !isLiveCollaborationEnabled() ||
      (this.info.drive.accountId &&
        this.info.drive.accountId !== getGoogleDriveAccountId())
    ) {
      this.realtimeProvider?.disconnect()
      this.realtimeChanged()
      return
    }
    if (this.realtimeProvider) {
      this.realtimeProvider.connect()
      this.realtimeChanged()
      return
    }
    await this.ensureRealtimeProvider()
  }

  private async ensureRealtimeProvider() {
    if (
      this.isStopped() ||
      this.realtimeProvider ||
      this.realtimePending ||
      !this.createRealtime
    )
      return
    this.realtimePending = true
    try {
      const provider = await this.createRealtime().catch(() => undefined)
      if (!provider) return
      // The preference can change while the provider module or ticket loads.
      if (this.isStopped() || !isLiveCollaborationEnabled()) {
        provider.close()
        return
      }
      this.realtimeProvider = provider
      realtimeProviders.set(this.info.id, provider)
      notifyRealtimeProviders()
      provider.attach(this.doc)
      this.unsubscribeRealtime = provider.subscribe(() =>
        this.realtimeChanged(),
      )
      provider.connect()
      this.realtimeChanged()
    } finally {
      this.realtimePending = false
    }
  }

  private publishSyncState() {
    if (this.dirty && this.isReadOnly) {
      const message =
        'Unsynced changes are preserved in this browser. Make a copy to keep editing this view-only document.'
      const previous = this.saveStatus
      this.publish('error', message)
      if (previous.phase !== 'error' || previous.error !== message)
        toast.error(message, { id: `drive-sync:${this.info.id}` })
    } else this.publish(this.dirty ? 'pending' : 'synced')
  }

  private schedule() {
    if (this.stopped || !this.info.drive || this.isReadOnly || this.sizeBlocked)
      return
    clearTimeout(this.idle)
    this.idle = setTimeout(() => {
      void this.sync()
    }, saveTiming.idleMs)
    this.deadline ??= setTimeout(() => {
      this.deadline = undefined
      void this.sync()
    }, saveTiming.maxWaitMs)
  }

  private check = () => {
    if (!this.info.drive || this.sizeBlocked) return
    void this.sync(true)
  }

  private checkDriveAccount() {
    const accountId = this.info.drive?.accountId
    if (accountId && accountId !== getGoogleDriveAccountId())
      throw new GoogleDriveAuthError(
        'Reconnect the original Google Drive account.',
      )
  }

  private async download(initial?: DriveFileVersion) {
    this.checkDriveAccount()
    const remote = await readConceptFile(
      this.info.drive!.fileId,
      this.abort.signal,
      initial,
      this.info.drive!.resourceKey,
    )
    this.realtimeProvider?.sendCapabilities(
      capabilitiesFromDrive(remote.file.capabilities),
    )
    if (this.isStopped()) return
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
      const previousName = this.remoteFilename?.replace(/\.concept$/i, '')
      const mergedName = () => {
        const localName = documentName(this.doc, this.info.name)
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
          applyUpdate(merged, encodeStateAsUpdate(this.doc))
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
          this.etag = undefined
          throw new PackageSizeError(
            'Combining these changes would exceed the package size limit. Download your local changes and split the content into separate documents.',
          )
        } finally {
          merged.destroy()
        }
      }
      const repository = documentAssets(this.doc)
      if (repository) {
        await repository.importAssets(
          incoming.assets,
          this.abort.signal,
          checkMerge,
        )
      } else {
        checkMerge([])
      }
      if (this.isStopped()) return
      const name = mergedName()
      applyUpdate(this.doc, incoming.update)
      if (this.doc.getMap<string>('metadata').get('name') !== name) {
        this.doc.getMap<string>('metadata').set('name', name)
        snapshot.getMap<string>('metadata').set('name', name)
      }
      this.acknowledged = await snapshotRevision({
        ...incoming,
        name: documentName(snapshot, embeddedName),
        update: encodeStateAsUpdate(snapshot),
      })
      this.remoteFilename = remote.file.name
      this.etag = remote.etag
      const isReadOnly = isDriveFileReadOnly(remote.file)
      if (isReadOnly) {
        this.info.readOnly = true
        if (this.info.drive) this.info.drive.readOnly = true
      } else if (remote.file.capabilities?.canEdit === true) {
        this.info.readOnly = false
        if (this.info.drive) this.info.drive.readOnly = false
      }
      const generation = this.version
      this.dirty = await this.differsFrom(this.acknowledged)
      this.dirty ||= generation !== this.version
      const lastSyncedAt = this.dirty ? undefined : Date.now()
      const savedRevision = this.dirty ? undefined : this.acknowledged
      const info = await this.persistMetadata(
        this.dirty
          ? undefined
          : {
              lastSyncedAt,
              savedRevision,
              readOnly: this.info.drive?.readOnly,
            },
      )
      this.setStatus({
        ...this.saveStatus,
        ...(lastSyncedAt === undefined ? {} : { lastSyncedAt }),
        remoteRevision: remote.file.headRevisionId ?? remote.file.version,
        offlineAvailable: info.drive?.offlineAvailable,
        readOnly: this.isReadOnly,
      })
      this.publishSyncState()
    } finally {
      snapshot.destroy()
    }
  }

  sync(checkRemote = false): Promise<void> {
    if (this.running) {
      if (checkRemote && this.info.drive) this.reconcileAgain = true
      return this.running
    }
    if (
      this.stopped ||
      (!this.dirty && (!checkRemote || !this.info.drive)) ||
      (this.info.drive && this.sizeBlocked && !checkRemote)
    )
      return Promise.resolve()
    clearTimeout(this.idle)
    clearTimeout(this.deadline)
    this.deadline = undefined
    this.sizeBlocked = false
    this.running = this.run(checkRemote)
      .catch((error: unknown) => this.fail(error))
      .finally(() => {
        this.running = undefined
        if (!this.stopped && (this.urgent || this.reconcileAgain)) {
          const check = this.reconcileAgain
          this.urgent = false
          this.reconcileAgain = false
          void this.sync(check)
          return
        }
        this.runMissingCheckNow()
        if (this.dirty && !this.stopped && this.saveStatus.phase === 'pending')
          this.schedule()
      })
    return this.running
  }

  private async run(checkRemote: boolean) {
    this.checkDriveAccount()
    if (!this.info.drive) {
      const version = this.version
      this.publish('saving')
      try {
        await this.persistence.flush?.()
      } catch (error) {
        if (version === this.version) throw error
        return
      }
      if (this.isStopped()) return
      if (version === this.version) {
        this.dirty = false
        this.publish('local')
      }
      return
    }
    if (checkRemote || !this.etag) {
      const current =
        this.etag && this.acknowledged
          ? await getFileMetadata(
              this.info.drive.fileId,
              this.abort.signal,
              this.info.drive.resourceKey,
            )
          : undefined
      if (current)
        this.realtimeProvider?.sendCapabilities(
          capabilitiesFromDrive(current.file.capabilities),
        )
      const permissionsChanged =
        current?.file.capabilities !== undefined &&
        isDriveFileReadOnly(current.file) !== this.isReadOnly
      if (!current || current.etag !== this.etag || permissionsChanged) {
        this.publish('reconciling')
        await this.download(current)
      }
    }
    for (
      let attempt = 0;
      this.dirty && !this.stopped && !this.isReadOnly;
      attempt++
    ) {
      if (attempt === 5)
        throw new Error('Drive keeps changing. Try syncing again.')
      this.publish('saving')
      await this.persistence.flush?.()
      let snapshot
      let snapshotVersion = this.version
      try {
        snapshot = await captureSnapshot(
          documentName(this.doc, this.info.name),
          this.doc,
        )
      } catch (error) {
        if (!(error instanceof IncompleteAssetsError)) throw error
        this.waitingForAssets = true
        this.publish('reconciling')
        await this.download()
        snapshotVersion = this.version
        snapshot = await captureSnapshot(
          documentName(this.doc, this.info.name),
          this.doc,
        )
      }
      if (this.isStopped()) return
      const revision = await snapshotRevision(snapshot)
      if (this.isStopped()) return
      if (revision === this.acknowledged) {
        if (this.version === snapshotVersion) {
          this.dirty = false
        } else {
          const generation = this.version
          this.dirty = await this.differsFrom(revision)
          this.dirty ||= generation !== this.version
        }
        if (this.dirty) continue
        break
      }
      try {
        const content = await writePackage(snapshot, {
          signal: this.abort.signal,
        })
        if (this.isStopped()) return
        const name = snapshot.name
        const filename =
          name === this.remoteFilename?.replace(/\.concept$/i, '')
            ? this.remoteFilename
            : undefined
        this.checkDriveAccount()
        const remote = await updateConceptFile(
          this.info.drive.fileId,
          name,
          content,
          this.etag!,
          filename,
          this.abort.signal,
          this.info.drive.resourceKey,
        )
        if (this.isStopped()) return
        this.etag = remote.etag
        this.remoteFilename = remote.file.name
        this.acknowledged = revision
        this.publication?.publish({
          protocol: 1,
          storage: 'google-drive',
          fileId: this.info.drive.fileId,
          validator: remote.etag,
          revision,
        })
        this.realtimeProvider?.notifyPublication()
        if (this.version === snapshotVersion) {
          this.dirty = false
        } else {
          const generation = this.version
          this.dirty = await this.differsFrom(revision)
          this.dirty ||= generation !== this.version
        }
        this.retryCount = 0
        const lastSyncedAt = Date.now()
        const savedRevision = revision
        const remoteRevision = remote.file.headRevisionId ?? remote.file.version
        await this.persistMetadata({
          lastSyncedAt,
          savedRevision,
          revision: remoteRevision,
        })
        this.setStatus({
          ...this.saveStatus,
          lastSyncedAt,
          remoteRevision,
        })
        this.publishSyncState()
        return
      } catch (error) {
        if (
          error instanceof PackageSizeError &&
          snapshotVersion !== this.version
        )
          continue
        if (!(error instanceof DriveError) || error.status !== 412) throw error
        this.publish('reconciling')
        await this.download()
      }
    }
    if (!this.stopped) {
      await this.persistMetadata()
      this.publishSyncState()
    }
  }

  private fail(error: unknown, notify = true) {
    notify &&= this.actionRecovery === 0
    if (error instanceof PackageSizeError) {
      this.sizeBlocked = true
      clearTimeout(this.idle)
      clearTimeout(this.deadline)
      this.deadline = undefined
      clearTimeout(this.missingTimer)
      this.missingTimer = undefined
      this.urgent = false
      this.reconcileAgain = false
      this.publish('error', error.message)
      if (notify && !this.stopped)
        toast.error(error.message, { id: `drive-sync:${this.info.id}` })
      return
    }
    if (error instanceof IncompleteAssetsError) {
      this.waitingForAssets = true
      this.publish('missing-assets')
      void this.persistMetadata().catch(() => {})
      this.runMissingCheckNow()
      return
    }
    const message =
      error instanceof Error ? error.message : 'Could not save changes.'
    const auth =
      isGoogleDriveAuthError(error) ||
      (error instanceof DriveError && error.status === 401)
    const renameFailed =
      Boolean(this.remoteFilename) &&
      documentName(this.doc, this.info.name) !==
        this.remoteFilename!.replace(/\.concept$/i, '')
    const localFailure = !this.info.drive
    if (!this.stopped) {
      if (renameFailed) {
        if (
          notify &&
          !auth &&
          (typeof navigator === 'undefined' || navigator.onLine)
        )
          toast.error('Could not rename the file on Google Drive.', {
            id: `drive-rename:${this.info.id}`,
          })
      } else if (
        notify &&
        !auth &&
        (localFailure || typeof navigator === 'undefined' || navigator.onLine)
      )
        toast.error(message, {
          id: `drive-sync:${this.info.id}`,
        })
    }
    const offline =
      Boolean(this.info.drive) &&
      typeof navigator !== 'undefined' &&
      !navigator.onLine
    this.publish(
      auth ? 'auth-required' : offline ? 'offline' : 'error',
      message,
    )
    const retryable =
      !auth &&
      (!(error instanceof DriveError) ||
        error.status === 429 ||
        error.status >= 500)
    if (
      retryable &&
      !this.stopped &&
      this.info.drive &&
      !this.waitingForAssets
    ) {
      clearTimeout(this.idle)
      this.idle = setTimeout(
        () => {
          void this.sync(true)
        },
        Math.min(60_000, 1000 * 2 ** Math.min(this.retryCount++, 6)),
      )
    }
  }

  requestUrgentSave() {
    if (this.stopped || this.isReadOnly || !this.info.drive) return
    this.dirty = true
    if (this.running) this.urgent = true
    else void this.sync()
  }

  async recoverAssets() {
    try {
      await captureSnapshot(documentName(this.doc, this.info.name), this.doc)
    } catch (error) {
      if (!(error instanceof IncompleteAssetsError) || !this.info.drive)
        throw error
      this.actionRecovery++
      try {
        await this.sync(true)
        await captureSnapshot(documentName(this.doc, this.info.name), this.doc)
      } finally {
        this.actionRecovery--
      }
    }
  }

  private visibilityChanged = () => {
    if (document.visibilityState === 'hidden') {
      clearTimeout(this.missingTimer)
      clearTimeout(this.missingDebounce)
      this.missingTimer = undefined
      this.missingDebounce = undefined
    } else {
      this.missingAttempts = 0
      this.check()
      this.runMissingCheckNow()
    }
  }

  private scheduleMissingCheck() {
    if (this.stopped || !this.info.drive || this.missingTimer) return
    clearTimeout(this.missingDebounce)
    this.missingDebounce = setTimeout(() => {
      this.missingDebounce = undefined
      this.runMissingCheck()
    }, missingCheckDebounceMs)
  }

  private runMissingCheckNow() {
    clearTimeout(this.missingDebounce)
    this.missingDebounce = undefined
    this.runMissingCheck()
  }

  private runMissingCheck() {
    if (
      this.stopped ||
      !this.info.drive ||
      !navigator.onLine ||
      document.visibilityState === 'hidden'
    )
      return
    if (this.missingTimer || this.sizeBlocked) return
    let required
    try {
      required = collectReferences(encodeStateAsUpdate(this.doc))
    } catch {
      return
    }
    void documentAssets(this.doc)
      ?.list()
      .then((assets) => {
        if (
          this.stopped ||
          this.missingTimer ||
          this.sizeBlocked ||
          !navigator.onLine ||
          document.visibilityState === 'hidden'
        )
          return
        const available = new Set(assets.map((asset) => asset.id))
        const missing = [
          ...required,
          ...(this.info.recoveryMissingAssets ?? []),
        ].some((id) => !available.has(id))
        this.waitingForAssets = missing
        if (!missing) {
          this.missingAttempts = 0
          return
        }
        if (this.saveStatus.offlineAvailable)
          void this.setOfflineAvailable(false).catch(() => {})
        const delay = Math.min(
          assetReconciliation.maximumMs,
          assetReconciliation.initialMs *
            2 ** Math.min(this.missingAttempts++, 8),
        )
        this.missingTimer = setTimeout(
          () => {
            this.missingTimer = undefined
            if (navigator.onLine && document.visibilityState !== 'hidden')
              void this.sync(true)
          },
          delay * (1 + Math.random() * assetReconciliation.jitter),
        )
      })
      .catch((error: unknown) => this.fail(error))
  }

  async setOfflineAvailable(value: boolean) {
    if (value)
      await captureSnapshot(documentName(this.doc, this.info.name), this.doc)
    await this.persistence.flush?.()
    await localDocumentStorage.patch(this.info.id, (current) => ({
      ...current,
      drive: current.drive
        ? { ...current.drive, offlineAvailable: value }
        : undefined,
    }))
    this.setStatus({
      ...this.saveStatus,
      offlineAvailable: value,
    })
  }

  async stop() {
    if (this.isStopped()) return
    this.stopped = true
    this.abort.abort()
    clearTimeout(this.idle)
    clearTimeout(this.deadline)
    this.doc.off('update', this.changed)
    this.unsubscribeAuth?.()
    this.unsubscribeAssets?.()
    this.assets?.close()
    this.unsubscribePublication?.()
    this.publication?.close()
    this.unsubscribeLiveCollaboration?.()
    this.unsubscribeRealtime?.()
    this.realtimeProvider?.detach()
    this.realtimeProvider?.close()
    if (
      this.realtimeProvider &&
      !this.background &&
      realtimeProviders.get(this.info.id) === this.realtimeProvider
    ) {
      realtimeProviders.delete(this.info.id)
      notifyRealtimeProviders()
    }
    clearTimeout(this.missingTimer)
    clearTimeout(this.missingDebounce)
    document.removeEventListener('visibilitychange', this.visibilityChanged)
    window.removeEventListener('focus', this.check)
    window.removeEventListener('online', this.check)
    if (documentSessions.get(this.info.id) === this)
      documentSessions.delete(this.info.id)
    await this.running
    if (this.dirty)
      await (this.info.drive
        ? this.persistMetadata()
        : this.persistence.flush?.())
    if (!this.background && !documentSessions.has(this.info.id))
      clearSaveStatus(this.info.id)
  }
}
