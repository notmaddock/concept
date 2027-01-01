import { Doc, applyUpdate, encodeStateAsUpdate } from 'yjs'
import * as decoding from 'lib0/decoding'
import * as encoding from 'lib0/encoding'
import {
  messageYjsSyncStep1,
  messageYjsSyncStep2,
  messageYjsUpdate,
  writeSyncStep2,
} from 'y-protocols/sync'
import { realtimePolicy } from './policy'
import { encodeControlMessage, parseClientControlMessage } from './protocol'
import { verifyRealtimeTicket } from './ticket'
import type { DocumentCapabilities } from './capabilities'
import type { RealtimePolicy } from './policy'
import type { ClientControlMessage } from './protocol'

/** y-protocols awareness messages start with this tag (not exported by y-protocols). */
const messageAwareness = 3

/** A connected socket as seen by the room; the DO adapts WebSocket to this. */
export interface RoomSocket {
  readonly id: string
  send: (data: string | Uint8Array) => void
  close: (code?: number, reason?: string) => void
}

/** The subset of a client that survives hibernation. */
export interface RoomClientSnapshot {
  adapterId: string
  userId: string
  capabilities: DocumentCapabilities
}

/** Drive-backed capability check for one user; undefined means no access. */
export interface DriveVerifier {
  /**
   * Resolves to undefined when the user genuinely has no access. Throws when
   * the check could not be completed (network, 5xx, expired refresh token), so
   * callers can avoid revoking a user over a transient Drive failure.
   */
  verify: (
    fileId: string,
    userId: string,
  ) => Promise<DocumentCapabilities | undefined>
}

export interface DocumentRoomDeps {
  fileId: string
  secret: string
  verifier: DriveVerifier
  now?: () => number
  policy?: Partial<RealtimePolicy>
  /**
   * Called when revalidation changes a client's capabilities. The Durable
   * Object persists these into the socket attachment so a hibernation wake-up
   * does not restore a downgraded or revoked client at its ticket-time rights.
   */
  onCapabilitiesChanged?: (
    adapterId: string,
    capabilities: DocumentCapabilities,
  ) => void
}

interface RoomClient {
  socket: RoomSocket
  userId: string
  capabilities: DocumentCapabilities
}

interface Verdict {
  at: number
  capabilities: DocumentCapabilities | undefined
}

/**
 * One room per Drive fileId. Routes y-protocols messages between connected
 * clients, buffers recent updates so a late joiner can catch up, enforces the
 * `edit` capability server-side, and revokes clients whose Drive capabilities
 * were lost. The buffer is a cache, never a source of truth: Drive remains the
 * only durable store.
 */
export class DocumentRoom {
  private readonly fileId: string
  private readonly secret: string
  private readonly verifier: DriveVerifier
  private readonly now: () => number
  private readonly policy: RealtimePolicy
  private readonly clients = new Map<string, RoomClient>()
  private readonly verdicts = new Map<string, Verdict>()
  /**
   * Revalidation currently in flight per user. A burst of `capabilities` or
   * `publication` frames joins the running check instead of fanning out into
   * parallel Drive requests for the same user. Resolves to the verdict so an
   * admission can apply the same fresh capabilities it just verified.
   */
  private readonly revalidatingUsers = new Map<
    string,
    Promise<Verdict | undefined>
  >()
  private readonly onCapabilitiesChanged?: DocumentRoomDeps['onCapabilitiesChanged']
  private buffer = new Doc()
  private bufferedUpdates = 0
  /** Latest awareness frame per socket, replayed to late joiners (cache only). */
  private readonly awarenessBuffer = new Map<string, Uint8Array>()

  constructor(deps: DocumentRoomDeps) {
    this.fileId = deps.fileId
    this.secret = deps.secret
    this.verifier = deps.verifier
    this.now = deps.now ?? (() => Date.now())
    this.policy = { ...realtimePolicy, ...deps.policy }
    this.onCapabilitiesChanged = deps.onCapabilitiesChanged
  }

  clientCount() {
    return this.clients.size
  }

  /** The admitted client behind an adapter id, for persisting its attachment. */
  client(adapterId: string) {
    const client = this.clients.get(adapterId)
    return client
      ? {
          userId: client.userId,
          capabilities: client.capabilities,
        }
      : undefined
  }

  /**
   * Re-registers a socket that came back from hibernation. The DO persists
   * `RoomClientSnapshot` with each WebSocket, so a woken object can relay and
   * revalidate without replaying the ticket handshake.
   */
  restore(
    socket: Pick<RoomSocket, 'send' | 'close'> | undefined,
    snapshot: RoomClientSnapshot,
  ): void {
    if (!socket) return
    this.clients.set(snapshot.adapterId, {
      // Spread would drop prototype methods on a real WebSocket, so wrap it.
      socket: {
        id: snapshot.adapterId,
        send: (data) => socket.send(data),
        close: (code, reason) => socket.close(code, reason),
      },
      userId: snapshot.userId,
      capabilities: snapshot.capabilities,
    })
  }

  /**
   * Verifies the ticket and admits the socket. Returns false when rejected.
   *
   * The admission-time Drive revalidation runs BEFORE the client is
   * registered: the joining socket stays outside the active room until the
   * permission check settles, so a reconnect with an unexpired ticket cannot
   * enter with stale capabilities while the check is pending. The effective
   * capabilities are then persisted (via `onRegistered`) and acknowledged
   * (via `admitted`) together.
   *
   * `onRegistered` runs after the client is registered but before the
   * `admitted` acknowledgement is sent. First-message authentication needs
   * this ordering: the Durable Object persists the socket attachment inside
   * the callback, so frames the client sends as soon as it sees `admitted`
   * already find their session restored.
   */
  async admit(
    socket: RoomSocket,
    ticket: string,
    onRegistered?: (client: RoomClientSnapshot) => void,
  ): Promise<boolean> {
    const payload = await verifyRealtimeTicket(ticket, this.secret, this.now())
    if (
      !payload ||
      payload.fileId !== this.fileId ||
      !payload.capabilities.view
    ) {
      try {
        socket.send(
          encodeControlMessage({
            type: 'error',
            message: 'Invalid or expired ticket.',
          }),
        )
      } catch {
        // The upgrade may already be torn down; close is still safe to call.
      }
      socket.close(4401, 'invalid ticket')
      return false
    }

    // Revalidate before registering. This joins any check already in flight
    // for the same user and applies the verdict to that user's existing
    // clients, so a mid-session downgrade reaches them without waiting for
    // the next scheduled pass.
    const verdict = await this.revalidateUser(payload.userId)

    let effective: DocumentCapabilities
    if (verdict === undefined) {
      // Transient Drive failure with no prior verdict: fall back to the
      // ticket's capabilities rather than revoking over a Drive blip.
      effective = payload.capabilities
    } else if (!verdict.capabilities || !verdict.capabilities.view) {
      // Drive confirms the user has no access: refuse admission outright
      // instead of admitting and immediately revoking. Send 'revoked' with
      // all capabilities disabled so a reconnecting client clears any stale
      // permissions from its previous session before the socket closes.
      const revoked: DocumentCapabilities = {
        view: false,
        edit: false,
        comment: false,
      }
      try {
        socket.send(
          encodeControlMessage({
            type: 'revoked',
            capabilities: revoked,
          }),
        )
      } catch {
        // The upgrade may already be torn down; close is still safe to call.
      }
      socket.close(4403, 'access revoked')
      return false
    } else {
      effective = verdict.capabilities
    }

    const client: RoomClient = {
      socket,
      userId: payload.userId,
      capabilities: effective,
    }
    this.clients.set(socket.id, client)
    onRegistered?.({
      adapterId: socket.id,
      userId: client.userId,
      capabilities: client.capabilities,
    })
    this.safeSend(
      client,
      encodeControlMessage({
        type: 'admitted',
        capabilities: effective,
      }),
    )
    return true
  }

  /** Whether the room currently holds this adapter id. */
  hasClient(socketId: string): boolean {
    return this.clients.has(socketId)
  }

  /**
   * Handles one frame from a client. Returns the type of a control message the
   * room acted on, so the Durable Object can react without parsing the same
   * JSON a second time. An ignored control message (e.g. a publication hint
   * from a view-only client) resolves to undefined.
   */
  receive(
    socketId: string,
    data: string | Uint8Array,
  ): ClientControlMessage['type'] | undefined {
    const client = this.clients.get(socketId)
    if (!client) return undefined
    if (typeof data === 'string') return this.receiveControl(client, data)
    if (data.byteLength === 0) return undefined
    const messageType = data[0]
    if (messageType === messageYjsSyncStep1) {
      // Catch the joiner up from the buffered cache; Drive reconciles the rest.
      let vector: Uint8Array
      try {
        const decoder = decoding.createDecoder(data)
        decoding.readVarUint(decoder) // message type
        vector = decoding.readVarUint8Array(decoder)
      } catch {
        // A truncated frame must not throw a RangeError out of the handler.
        return undefined
      }
      const encoder = encoding.createEncoder()
      writeSyncStep2(encoder, this.buffer, vector)
      this.safeSend(client, encoding.toUint8Array(encoder))
      for (const frame of this.awarenessBuffer.values())
        this.safeSend(client, frame)
      return undefined
    }
    if (
      messageType === messageYjsUpdate ||
      messageType === messageYjsSyncStep2
    ) {
      if (!client.capabilities.edit) {
        this.safeSend(
          client,
          encodeControlMessage({
            type: 'error',
            message: 'Edit permission is required to send document updates.',
          }),
        )
        return undefined
      }
      // Strip the frame to buffer the raw update; relay the original frame.
      let update: Uint8Array
      try {
        const decoder = decoding.createDecoder(data)
        decoding.readVarUint(decoder) // message type
        update = decoding.readVarUint8Array(decoder)
      } catch {
        // A truncated frame must not throw a RangeError out of the handler.
        return undefined
      }
      this.relayUpdate(client, update, data)
      return undefined
    }
    if (messageType === messageAwareness) {
      // Awareness is allowed for all admitted users.
      this.awarenessBuffer.set(socketId, data)
      if (this.awarenessBuffer.size > this.policy.bufferedUpdates)
        this.awarenessBuffer.delete(this.awarenessBuffer.keys().next().value!)
      this.relay(client, data)
    }
    return undefined
  }

  remove(socketId: string): void {
    this.clients.delete(socketId)
    this.awarenessBuffer.delete(socketId)
    if (this.clients.size === 0) {
      // Nobody is listening; drop the cache so a cold room holds no state.
      this.buffer.destroy()
      this.buffer = new Doc()
      this.bufferedUpdates = 0
      this.awarenessBuffer.clear()
      this.verdicts.clear()
    }
  }

  /** Drops the cached verdict for a user so the next pass re-checks Drive. */
  invalidateVerdict(userId: string): void {
    this.verdicts.delete(userId)
  }

  /** A Drive publication hint: permissions may have changed, re-check now. */
  notifyPublication(): void {
    // A save may have changed the ACL, so cached verdicts no longer count.
    // They are marked stale rather than dropped: if Drive cannot answer during
    // this pass, the last known verdict is still the best evidence we have and
    // the room survives the blip instead of being evicted wholesale.
    for (const verdict of this.verdicts.values()) verdict.at = 0
    void this.revalidate()
  }

  /** One revalidation pass over all connected clients (one Drive call per user). */
  async revalidate(): Promise<void> {
    const userIds = new Set(
      [...this.clients.values()].map((client) => client.userId),
    )
    // Verdicts for users who are no longer here would otherwise accumulate for
    // the life of the object.
    for (const cached of this.verdicts.keys())
      if (!userIds.has(cached)) this.verdicts.delete(cached)
    await Promise.all(
      [...userIds].map((userId) => this.revalidateUser(userId, true)),
    )
  }

  /**
   * Re-checks one user, joining a check that is already in flight so a burst
   * of hints costs a single Drive request rather than one per frame. Resolves
   * to the verdict so callers (e.g. admission) can act on the fresh
   * capabilities; undefined means the check was inconclusive and no prior
   * verdict exists.
   */
  private revalidateUser(
    userId: string,
    isBackground = false,
  ): Promise<Verdict | undefined> {
    const inFlight = this.revalidatingUsers.get(userId)
    if (inFlight) return inFlight
    const run = this.runRevalidation(userId, isBackground)
    this.revalidatingUsers.set(userId, run)
    const settle = () => {
      this.revalidatingUsers.delete(userId)
    }
    run.then(settle, settle)
    return run
  }

  /**
   * Returns the cached verdict when fresh, otherwise re-checks Drive. A
   * transient Drive failure preserves the last known verdict; with no prior
   * verdict it resolves to undefined for a foreground check (callers fall
   * back to ticket-time capabilities) and caches a no-access verdict for a
   * background pass (the room cannot stay open on no evidence).
   */
  private async fetchVerdict(
    userId: string,
    isBackground: boolean,
  ): Promise<Verdict | undefined> {
    let verdict = this.verdicts.get(userId)
    if (!verdict || this.now() - verdict.at >= this.policy.verdictCacheTtlMs) {
      try {
        const capabilities = await this.verifier.verify(this.fileId, userId)
        verdict = { at: this.now(), capabilities }
        this.verdicts.set(userId, verdict)
      } catch {
        // Inconclusive check: keep the last known verdict rather than treating
        // a Drive outage as "no access", which would revoke every client.
        if (!verdict) {
          if (isBackground) {
            verdict = { at: this.now(), capabilities: undefined }
            this.verdicts.set(userId, verdict)
          } else {
            return undefined
          }
        }
      }
    }
    return verdict
  }

  private async runRevalidation(
    userId: string,
    isBackground: boolean,
  ): Promise<Verdict | undefined> {
    const verdict = await this.fetchVerdict(userId, isBackground)
    if (!verdict) return undefined
    for (const client of [...this.clients.values()]) {
      if (client.userId !== userId) continue
      const fresh = verdict.capabilities
      if (!fresh || !fresh.view) {
        // Loss of view closes the socket.
        client.capabilities = { view: false, edit: false, comment: false }
        this.onCapabilitiesChanged?.(client.socket.id, client.capabilities)
        this.safeSend(
          client,
          encodeControlMessage({
            type: 'revoked',
            capabilities: client.capabilities,
          }),
        )
        client.socket.close(4403, 'access revoked')
        this.remove(client.socket.id)
        continue
      }
      const lost =
        (client.capabilities.edit && !fresh.edit) ||
        (client.capabilities.comment && !fresh.comment)
      // Only persist (and reassign) when Drive actually moved rights; a
      // periodic revalidation pass writing identical capabilities would force
      // a DO storage write per socket every interval. A lost right is one of
      // these changes, so `changed` covers `lost` as well.
      const changed =
        client.capabilities.view !== fresh.view ||
        client.capabilities.edit !== fresh.edit ||
        client.capabilities.comment !== fresh.comment
      if (changed) {
        client.capabilities = fresh
        this.onCapabilitiesChanged?.(client.socket.id, fresh)
      }
      if (lost) {
        // Loss of edit (but not view) downgrades to awareness-only.
        this.safeSend(
          client,
          encodeControlMessage({ type: 'revoked', capabilities: fresh }),
        )
      }
    }
    return verdict
  }

  private receiveControl(
    client: RoomClient,
    data: string,
  ): ClientControlMessage['type'] | undefined {
    const message = parseClientControlMessage(data)
    if (!message) return undefined
    if (message.type === 'capabilities') {
      // Client-provided snapshots accelerate, never replace, the server check.
      this.invalidateVerdict(client.userId)
      void this.revalidateUser(client.userId)
      return 'capabilities'
    }
    if (message.type === 'publication') {
      // Only an editor can publish, and the hint re-checks the whole room: a
      // viewer could otherwise amplify one socket into unbounded Drive calls.
      if (!client.capabilities.edit) return undefined
      this.notifyPublication()
      return 'publication'
    }
    return message.type
  }

  private relayUpdate(
    client: RoomClient,
    update: Uint8Array,
    frame: Uint8Array,
  ): void {
    try {
      applyUpdate(this.buffer, update)
      this.bufferedUpdates++
      if (this.bufferedUpdates > this.policy.bufferedUpdates) {
        // Compact the cache so it stays bounded; content is unchanged.
        const compacted = new Doc()
        applyUpdate(compacted, encodeStateAsUpdate(this.buffer))
        this.buffer.destroy()
        this.buffer = compacted
        this.bufferedUpdates = 1
      }
    } catch {
      // A malformed update must not break the room; drop it.
      return
    }
    this.relay(client, frame)
  }

  private relay(sender: RoomClient, data: string | Uint8Array): void {
    for (const client of this.clients.values())
      if (client.socket.id !== sender.socket.id) this.safeSend(client, data)
  }

  /**
   * Sends to a client socket, dropping the client if the socket is already
   * dying: the runtime may not have fired webSocketClose yet, and a bare send
   * would throw InvalidStateError out of the message handler.
   */
  private safeSend(client: RoomClient, data: string | Uint8Array): void {
    try {
      client.socket.send(data)
    } catch {
      this.remove(client.socket.id)
    }
  }
}
