import { encodeStateAsUpdate } from 'yjs'
import type { Doc } from 'yjs'
import { toast } from 'sonner'
import { PackageSizeError, snapshotRevision } from './package'
import {
  captureRevisionSnapshot,
  documentAssets,
  IncompleteAssetsError,
} from './working'
import type { DocumentInfo, DocumentPersistence } from './storage'
import {
  GoogleDriveAuthError,
  getGoogleDriveAccountId,
  isGoogleDriveAuthError,
  isGoogleDriveConnected,
  prepareGoogleDriveAuth,
  subscribeGoogleDriveAuth,
} from './drive/auth'
import { DriveError } from './drive/api'
import { assertDriveAccount } from './drive/account'
import type { DocumentAssetResolver } from './asset-session'
import type { PublicationTransport } from './publication'
import type { RealtimeProvider } from './realtime/realtime'

import {
  createSaveStatusReporter,
  getSaveStatus,
  setSaveStatus,
  clearSaveStatus,
  subscribeSaveStatus,
  hasRevisionMetadataRequest,
  setRevisionMetadataRequest,
} from './sync/save-status'
import type { SaveStatus, SaveStatusReporter } from './sync/save-status'
import {
  createRealtimeManager,
  getRealtimeProvider,
  subscribeRealtimeProviders,
} from './sync/realtime'
import type { RealtimeManager } from './sync/realtime'
import {
  createSyncPersistence,
  documentName,
  mergeConcept,
} from './sync/persistence'
import type { SyncPersistence } from './sync/persistence'
import { createSaveQueue, saveTiming } from './sync/save-queue'
import type { SaveQueue } from './sync/save-queue'
import { createDriveReconciler } from './sync/drive-reconciliation'
import type { DriveReconciler } from './sync/drive-reconciliation'
import { assetReconciliation, createAssetRecovery } from './sync/asset-recovery'
import type { AssetRecovery } from './sync/asset-recovery'

export {
  getSaveStatus,
  setSaveStatus,
  clearSaveStatus,
  subscribeSaveStatus,
  getRealtimeProvider,
  subscribeRealtimeProviders,
  documentName,
  mergeConcept,
  saveTiming,
  assetReconciliation,
}
export type { SaveStatus }

export const documentSessions = new Map<string, DocumentSync>()

export function setRevisionMetadataRequested(id: string, requested: boolean) {
  setRevisionMetadataRequest(id, requested)
  documentSessions.get(id)?.setRevisionMetadataRequested(requested)
}

export class DocumentSync {
  assets?: DocumentAssetResolver
  private stopped = false
  private version = 0
  private dirty = false
  private readonly abort = new AbortController()

  private readonly statusReporter: SaveStatusReporter
  private readonly realtimeManager: RealtimeManager
  private readonly syncPersistence: SyncPersistence
  private readonly queue: SaveQueue
  private readonly reconciler: DriveReconciler
  private readonly assetRecovery: AssetRecovery

  private unsubscribePublication?: () => void
  private unsubscribeAssets?: () => void
  private unsubscribeAuth?: () => void

  get isReadOnly() {
    return Boolean(this.info.readOnly || this.info.drive?.readOnly)
  }

  get realtime() {
    return this.realtimeManager.provider
  }

  constructor(
    readonly info: DocumentInfo,
    readonly doc: Doc,
    persistence: DocumentPersistence,
    private publication?: PublicationTransport,
    private background = false,
    realtime?: RealtimeProvider,
    createRealtime?: () => Promise<RealtimeProvider | undefined>,
  ) {
    this.dirty = info.drive?.dirty ?? false

    this.statusReporter = createSaveStatusReporter({
      id: info.id,
      background,
      isStopped: () => this.stopped,
      isReadOnly: () => this.isReadOnly,
      getEtag: () => this.reconciler.etag,
      getVersion: () => this.version,
      content: () => this.content(),
    })

    this.syncPersistence = createSyncPersistence({
      doc,
      info,
      persistence,
      getDirty: () => this.dirty,
      getVersion: () => this.version,
      getEtag: () => this.reconciler.etag,
      getRemoteFilename: () => this.reconciler.remoteFilename,
      setDirty: (dirty) => {
        this.dirty = dirty
      },
      publish: (phase, error) => this.statusReporter.publish(phase, error),
      getStatus: () => this.statusReporter.getStatus(),
      setStatus: (status) => this.statusReporter.setStatus(status),
      onFailure: (error) => this.fail(error),
    })

    this.realtimeManager = createRealtimeManager({
      id: info.id,
      doc,
      info,
      background,
      isStopped: () => this.stopped,
      createRealtime,
      statusReporter: this.statusReporter,
    })

    if (realtime) this.realtimeManager.registerInitial(realtime)

    this.assetRecovery = createAssetRecovery({
      doc,
      info,
      isStopped: () => this.stopped,
      syncRemote: (checkRemote) => this.queue.sync(checkRemote),
      setOfflineAvailable: (value) =>
        this.syncPersistence.setOfflineAvailable(value),
      onFailure: (error) => this.fail(error),
      isSizeBlocked: () => this.queue.sizeBlocked,
      getStatus: () => this.statusReporter.getStatus(),
    })

    this.reconciler = createDriveReconciler({
      doc,
      info,
      signal: this.abort.signal,
      isStopped: () => this.stopped,
      isReadOnly: () => this.isReadOnly,
      getVersion: () => this.version,
      getDirty: () => this.dirty,
      setDirty: (dirty) => {
        this.dirty = dirty
      },
      differsFrom: (revision) => this.differsFrom(revision),
      flush: () => this.syncPersistence.flush(),
      persistMetadata: (drive) => this.syncPersistence.persistMetadata(drive),
      publish: (phase, error) => this.statusReporter.publish(phase, error),
      getStatus: () => this.statusReporter.getStatus(),
      setStatus: (status) => this.statusReporter.setStatus(status),
      publishSyncState: () => this.publishSyncState(),
      sendCapabilities: (capabilities) =>
        this.realtimeManager.sendCapabilities(capabilities),
      notifyPublication: () => this.realtimeManager.notifyPublication(),
      publishPublication: (hint) => this.publication?.publish(hint),
      setWaitingForAssets: (waiting) =>
        this.assetRecovery.setWaitingForAssets(waiting),
      resetRetry: () => this.queue.resetRetry(),
      initialEtag: info.drive?.etag,
      initialRemoteFilename: info.drive?.remoteFilename,
    })

    this.queue = createSaveQueue({
      isStopped: () => this.stopped,
      isReadOnly: () => this.isReadOnly,
      hasDrive: () => Boolean(this.info.drive),
      isDirty: () => this.dirty,
      getPhase: () => this.statusReporter.getStatus().phase,
      execute: (checkRemote) => this.executeSync(checkRemote),
      onFailure: (error) => this.fail(error),
      onSettled: () => {
        this.assetRecovery.runMissingCheckNow()
      },
    })

    this.statusReporter.setStatus({
      phase: 'loading',
      offlineAvailable: info.drive?.offlineAvailable,
      lastSyncedAt: info.drive?.lastSyncedAt,
      readOnly: this.isReadOnly,
    })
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

  private publishSyncState() {
    if (this.dirty && this.isReadOnly) {
      const message =
        'Unsynced changes are preserved in this browser. Make a copy to keep editing this view-only document.'
      const previous = this.statusReporter.getStatus()
      this.statusReporter.publish('error', message)
      if (previous.phase !== 'error' || previous.error !== message)
        toast.error(message, { id: `drive-sync:${this.info.id}` })
    } else this.statusReporter.publish(this.dirty ? 'pending' : 'synced')
  }

  setRevisionMetadataRequested(requested: boolean) {
    this.statusReporter.setRevisionMetadataRequested(requested)
  }

  async start() {
    if (this.info.drive) {
      if (this.info.drive.accountId && !getGoogleDriveAccountId()) {
        await prepareGoogleDriveAuth().catch(() => {})
        if (this.stopped) return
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
        await this.syncPersistence.persistMetadata()
      }
      try {
        await this.reconciler.download()
      } catch (error) {
        const keepLocal =
          (this.info.drive.offlineAvailable || this.dirty) && hasCachedContent
        this.fail(error, error instanceof PackageSizeError && keepLocal)
        if (!keepLocal) throw error
      }
    } else {
      this.syncPersistence.initializeName()
    }
    if (this.stopped) return
    const resolver = this.assetRecovery.createResolver()
    if (resolver) {
      this.assets = resolver
      this.assetRecovery.setAssets(resolver)
    }
    this.doc.on('update', this.changed)
    this.unsubscribeAssets = documentAssets(this.doc)?.subscribe(() => {
      if (this.stopped) return
      this.changed()
      this.requestUrgentSave()
    })
    this.unsubscribePublication = this.publication?.subscribe(() => {
      if (this.info.drive && isGoogleDriveConnected())
        void this.queue.sync(true)
    })
    if (this.info.drive && !this.background) {
      this.realtimeManager.subscribePreference()
      await this.realtimeManager.applyLiveCollaboration()
    }
    // PRE-EXISTING RACE (do not fix here — separate PR): if stop() runs while
    // the await above is pending, start() resumes below and registers
    // listeners after stop() has already cleaned up. A stopped check is needed
    // after each await in this method.
    document.addEventListener('visibilitychange', this.visibilityChanged)
    this.assetRecovery.scheduleMissingCheck()
    if (this.info.drive)
      this.unsubscribeAuth = subscribeGoogleDriveAuth(() => {
        if (isGoogleDriveConnected()) this.check()
        else this.fail(new GoogleDriveAuthError(), false)
      })
    if (!this.info.drive) {
      await this.syncPersistence.flush()
      this.statusReporter.publish('local')
    } else if (this.dirty && !this.isReadOnly) this.queue.schedule()
    window.addEventListener('focus', this.check)
    window.addEventListener('online', this.check)
    if (!this.background) {
      documentSessions.set(this.info.id, this)
      this.setRevisionMetadataRequested(
        hasRevisionMetadataRequest(this.info.id),
      )
    }
  }

  private changed = () => {
    ++this.version
    this.statusReporter.invalidateMetadata()
    this.queue.setSizeBlocked(false)
    if (this.isReadOnly) {
      this.assetRecovery.scheduleMissingCheck()
      return
    }
    const wasDirty = this.dirty
    this.dirty = true
    if (!this.info.drive) {
      this.syncPersistence.flushLocal()
      return
    }
    const nextName = documentName(this.doc, this.info.name)
    if (!wasDirty || nextName !== this.info.name) {
      this.info.name = nextName
      void this.syncPersistence
        .persistMetadata()
        .catch((error: unknown) => this.fail(error))
    }
    if (!this.queue.isRunning) this.statusReporter.publish('pending')
    this.queue.schedule()
    this.assetRecovery.scheduleMissingCheck()
  }

  private async executeSync(checkRemote: boolean): Promise<void> {
    if (!this.info.drive) {
      const version = this.version
      this.statusReporter.publish('saving')
      try {
        await this.syncPersistence.flush()
      } catch (error) {
        if (version === this.version) throw error
        return
      }
      if (this.stopped) return
      if (version === this.version) {
        this.dirty = false
        this.statusReporter.publish('local')
      }
      return
    }
    await this.reconciler.run(checkRemote)
  }

  sync(checkRemote = false): Promise<void> {
    return this.queue.sync(checkRemote)
  }

  private check = () => {
    if (!this.info.drive || this.queue.sizeBlocked) return
    void this.queue.sync(true)
  }

  private fail(error: unknown, notify = true) {
    notify &&= this.assetRecovery.actionRecovery === 0
    if (error instanceof PackageSizeError) {
      this.queue.setSizeBlocked(true)
      this.assetRecovery.cancelMissingCheck()
      this.statusReporter.publish('error', error.message)
      if (notify && !this.stopped)
        toast.error(error.message, { id: `drive-sync:${this.info.id}` })
      return
    }
    if (error instanceof IncompleteAssetsError) {
      this.assetRecovery.setWaitingForAssets(true)
      this.statusReporter.publish('missing-assets')
      void this.syncPersistence.persistMetadata().catch(() => {})
      this.assetRecovery.runMissingCheckNow()
      return
    }
    const message =
      error instanceof Error ? error.message : 'Could not save changes.'
    const auth =
      isGoogleDriveAuthError(error) ||
      (error instanceof DriveError && error.status === 401)
    const renameFailed =
      Boolean(this.reconciler.remoteFilename) &&
      documentName(this.doc, this.info.name) !==
        this.reconciler.remoteFilename!.replace(/\.concept$/i, '')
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
    this.statusReporter.publish(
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
      !this.assetRecovery.waitingForAssets
    ) {
      this.queue.scheduleRetry()
    }
  }

  requestUrgentSave() {
    if (this.stopped || this.isReadOnly || !this.info.drive) return
    this.dirty = true
    this.queue.requestUrgentSave()
  }

  async recoverAssets() {
    return this.assetRecovery.recoverAssets()
  }

  private visibilityChanged = () => {
    if (document.visibilityState !== 'hidden') this.check()
    this.assetRecovery.visibilityChanged()
  }

  async setOfflineAvailable(value: boolean) {
    return this.syncPersistence.setOfflineAvailable(value)
  }

  async stop() {
    if (this.stopped) return
    this.stopped = true
    this.abort.abort()
    this.queue.cancel()
    this.doc.off('update', this.changed)
    this.unsubscribeAuth?.()
    this.unsubscribeAssets?.()
    this.assetRecovery.dispose()
    this.unsubscribePublication?.()
    this.publication?.close()
    this.realtimeManager.dispose()
    document.removeEventListener('visibilitychange', this.visibilityChanged)
    window.removeEventListener('focus', this.check)
    window.removeEventListener('online', this.check)
    if (documentSessions.get(this.info.id) === this)
      documentSessions.delete(this.info.id)
    await this.queue.drain()
    if (this.dirty)
      await (this.info.drive
        ? this.syncPersistence.persistMetadata()
        : this.syncPersistence.flush())
    if (!this.background && !documentSessions.has(this.info.id))
      clearSaveStatus(this.info.id)
  }
}
