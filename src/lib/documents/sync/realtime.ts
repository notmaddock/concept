import { toast } from 'sonner'
import type { Doc } from 'yjs'
import type { DocumentInfo } from '../storage'
import type { DocumentCapabilities } from '../realtime/capabilities'
import {
  isLiveCollaborationEnabled,
  subscribeLiveCollaboration,
} from '../realtime/preferences'
import type { RealtimeProvider, RealtimeState } from '../realtime/realtime'
import { getGoogleDriveAccountId } from '../drive/auth'
import { createListenerSet } from '#/lib/listener'
import type { SaveStatusReporter } from './save-status'

const realtimeProviders = new Map<string, RealtimeProvider>()
const realtimeProviderListeners = createListenerSet()

export const getRealtimeProvider = (id: string) => realtimeProviders.get(id)

export function subscribeRealtimeProviders(listener: () => void) {
  return realtimeProviderListeners.subscribe(listener)
}

function notifyRealtimeProviders() {
  realtimeProviderListeners.notify()
}

export function registerRealtimeProvider(
  id: string,
  provider: RealtimeProvider,
) {
  realtimeProviders.set(id, provider)
  notifyRealtimeProviders()
}

export function unregisterRealtimeProvider(
  id: string,
  provider: RealtimeProvider,
) {
  if (realtimeProviders.get(id) === provider) {
    realtimeProviders.delete(id)
    notifyRealtimeProviders()
  }
}

export interface RealtimeManagerOptions {
  id: string
  doc: Doc
  info: DocumentInfo
  background: boolean
  isStopped: () => boolean
  createRealtime?: () => Promise<RealtimeProvider | undefined>
  statusReporter: SaveStatusReporter
}

export interface RealtimeManager {
  readonly provider: RealtimeProvider | undefined
  registerInitial: (provider: RealtimeProvider) => void
  applyLiveCollaboration: () => Promise<void>
  realtimeChanged: () => void
  sendCapabilities: (capabilities: DocumentCapabilities) => void
  notifyPublication: () => void
  subscribePreference: () => void
  dispose: () => void
}

export function createRealtimeManager(
  options: RealtimeManagerOptions,
): RealtimeManager {
  const {
    id,
    doc,
    info,
    background,
    isStopped,
    createRealtime,
    statusReporter,
  } = options

  let realtimeProvider: RealtimeProvider | undefined
  let realtimePending = false
  let unsubscribeRealtime: (() => void) | undefined
  let unsubscribeLiveCollaboration: (() => void) | undefined

  const realtimeChanged = () => {
    const provider = realtimeProvider
    if (!provider) return
    const state = provider.getState()
    const wasRevoked = statusReporter.getStatus().realtime?.status === 'revoked'
    const next: RealtimeState =
      state.status === 'disconnected' && !isLiveCollaborationEnabled()
        ? { ...state, status: 'disabled', peers: 0, collaborators: [] }
        : state
    statusReporter.setStatus({ ...statusReporter.getStatus(), realtime: next })
    if (state.status === 'revoked' && !wasRevoked)
      toast.error('Your access to this document changed on Google Drive.', {
        id: 'realtime-revoked:' + id,
      })
  }

  const ensureRealtimeProvider = async () => {
    if (isStopped() || realtimeProvider || realtimePending || !createRealtime)
      return
    realtimePending = true
    try {
      const provider = await createRealtime().catch(() => undefined)
      if (!provider) return
      // The preference can change while the provider module or ticket loads.
      if (isStopped() || !isLiveCollaborationEnabled()) {
        provider.close()
        return
      }
      realtimeProvider = provider
      registerRealtimeProvider(id, provider)
      provider.attach(doc)
      unsubscribeRealtime = provider.subscribe(() => realtimeChanged())
      provider.connect()
      realtimeChanged()
    } finally {
      realtimePending = false
    }
  }

  const applyLiveCollaboration = async () => {
    if (isStopped() || !info.drive || background) return
    if (
      !isLiveCollaborationEnabled() ||
      (info.drive.accountId &&
        info.drive.accountId !== getGoogleDriveAccountId())
    ) {
      realtimeProvider?.disconnect()
      realtimeChanged()
      return
    }
    if (realtimeProvider) {
      realtimeProvider.connect()
      realtimeChanged()
      return
    }
    await ensureRealtimeProvider()
  }

  const registerInitial = (provider: RealtimeProvider) => {
    realtimeProvider = provider
    if (!background) registerRealtimeProvider(id, provider)
  }

  const sendCapabilities = (capabilities: DocumentCapabilities) => {
    realtimeProvider?.sendCapabilities(capabilities)
  }

  const notifyPublication = () => {
    realtimeProvider?.notifyPublication()
  }

  const subscribePreference = () => {
    if (info.drive && !background) {
      unsubscribeLiveCollaboration = subscribeLiveCollaboration(() => {
        void applyLiveCollaboration()
      })
    }
  }

  const dispose = () => {
    unsubscribeLiveCollaboration?.()
    unsubscribeRealtime?.()
    realtimeProvider?.detach()
    realtimeProvider?.close()
    if (realtimeProvider && !background) {
      unregisterRealtimeProvider(id, realtimeProvider)
    }
  }

  return {
    get provider() {
      return realtimeProvider
    },
    registerInitial,
    applyLiveCollaboration,
    realtimeChanged,
    sendCapabilities,
    notifyPublication,
    subscribePreference,
    dispose,
  }
}
