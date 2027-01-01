import { encodeStateAsUpdate } from 'yjs'
import type { Doc } from 'yjs'
import {
  captureSnapshot,
  documentAssets,
  IncompleteAssetsError,
} from '../working'
import type { DocumentInfo } from '../storage'
import { assetRetryPolicy } from '../limits'
import { collectReferences } from '../references'
import { createDocumentAssetResolver } from '../asset-session'
import type { DocumentAssetResolver } from '../asset-session'
import { GoogleDriveAuthError, isGoogleDriveAuthError } from '../drive/auth'
import { DriveError } from '../drive/api'
import { PackageValidationError } from '../package'
import { documentName } from './persistence'

export const assetReconciliation = assetRetryPolicy

const missingCheckDebounceMs = 1500

export interface AssetRecoveryOptions {
  doc: Doc
  info: DocumentInfo
  isStopped: () => boolean
  syncRemote: (checkRemote?: boolean) => Promise<void>
  setOfflineAvailable: (value: boolean) => Promise<void>
  onFailure: (error: unknown) => void
  isSizeBlocked: () => boolean
  getStatus: () => { phase: string; error?: string; offlineAvailable?: boolean }
}

export interface AssetRecovery {
  readonly assets: DocumentAssetResolver | undefined
  readonly waitingForAssets: boolean
  readonly actionRecovery: number
  setAssets: (assets: DocumentAssetResolver) => void
  createResolver: () => DocumentAssetResolver | undefined
  scheduleMissingCheck: () => void
  runMissingCheckNow: () => void
  cancelMissingCheck: () => void
  visibilityChanged: () => void
  recoverAssets: () => Promise<void>
  setWaitingForAssets: (waiting: boolean) => void
  dispose: () => void
}

export function createAssetRecovery(
  options: AssetRecoveryOptions,
): AssetRecovery {
  const {
    doc,
    info,
    isStopped,
    syncRemote,
    setOfflineAvailable,
    onFailure,
    isSizeBlocked,
    getStatus,
  } = options

  let assets: DocumentAssetResolver | undefined
  let missingTimer: ReturnType<typeof setTimeout> | undefined
  let missingDebounce: ReturnType<typeof setTimeout> | undefined
  let missingAttempts = 0
  let waitingForAssets = false
  let actionRecovery = 0

  const createResolver = () => {
    const repository = documentAssets(doc)
    if (!repository) return undefined
    return createDocumentAssetResolver({
      repository,
      recover: info.drive
        ? async () => {
            await syncRemote(true)
            const status = getStatus()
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
  }

  const setAssets = (resolver: DocumentAssetResolver) => {
    assets = resolver
  }

  const scheduleMissingCheck = () => {
    if (isStopped() || !info.drive || missingTimer) return
    clearTimeout(missingDebounce)
    missingDebounce = setTimeout(() => {
      missingDebounce = undefined
      runMissingCheck()
    }, missingCheckDebounceMs)
  }

  const runMissingCheckNow = () => {
    clearTimeout(missingDebounce)
    missingDebounce = undefined
    runMissingCheck()
  }

  const cancelMissingCheck = () => {
    clearTimeout(missingTimer)
    missingTimer = undefined
  }

  const runMissingCheck = () => {
    if (
      isStopped() ||
      !info.drive ||
      !navigator.onLine ||
      document.visibilityState === 'hidden'
    )
      return
    if (missingTimer || isSizeBlocked()) return
    let required
    try {
      required = collectReferences(encodeStateAsUpdate(doc))
    } catch {
      return
    }
    void documentAssets(doc)
      ?.list()
      .then((assetsList) => {
        if (
          isStopped() ||
          missingTimer ||
          isSizeBlocked() ||
          !navigator.onLine ||
          document.visibilityState === 'hidden'
        )
          return
        const available = new Set(assetsList.map((asset) => asset.id))
        const missing = [
          ...required,
          ...(info.recoveryMissingAssets ?? []),
        ].some((id) => !available.has(id))
        waitingForAssets = missing
        if (!missing) {
          missingAttempts = 0
          return
        }
        if (getStatus().offlineAvailable)
          void setOfflineAvailable(false).catch(() => {})
        const delay = Math.min(
          assetReconciliation.maximumMs,
          assetReconciliation.initialMs * 2 ** Math.min(missingAttempts++, 8),
        )
        missingTimer = setTimeout(
          () => {
            missingTimer = undefined
            if (navigator.onLine && document.visibilityState !== 'hidden')
              void syncRemote(true)
          },
          delay * (1 + Math.random() * assetReconciliation.jitter),
        )
      })
      .catch((error: unknown) => onFailure(error))
  }

  const visibilityChanged = () => {
    if (document.visibilityState === 'hidden') {
      clearTimeout(missingTimer)
      clearTimeout(missingDebounce)
      missingTimer = undefined
      missingDebounce = undefined
    } else {
      missingAttempts = 0
      runMissingCheckNow()
    }
  }

  const recoverAssets = async () => {
    try {
      await captureSnapshot(documentName(doc, info.name), doc)
    } catch (error) {
      if (!(error instanceof IncompleteAssetsError) || !info.drive) throw error
      actionRecovery++
      try {
        await syncRemote(true)
        await captureSnapshot(documentName(doc, info.name), doc)
      } finally {
        actionRecovery--
      }
    }
  }

  const setWaitingForAssets = (waiting: boolean) => {
    waitingForAssets = waiting
  }

  const dispose = () => {
    clearTimeout(missingTimer)
    clearTimeout(missingDebounce)
    assets?.close()
  }

  return {
    get assets() {
      return assets
    },
    get waitingForAssets() {
      return waitingForAssets
    },
    get actionRecovery() {
      return actionRecovery
    },
    setAssets,
    createResolver,
    scheduleMissingCheck,
    runMissingCheckNow,
    cancelMissingCheck,
    visibilityChanged,
    recoverAssets,
    setWaitingForAssets,
    dispose,
  }
}
