import { DurableObject } from 'cloudflare:workers'
import type {
  DurableObjectState,
  WebSocket as WorkersWebSocket,
} from '@cloudflare/workers-types'
import { DocumentRoom } from '#/lib/documents/realtime/room'
import { createDriveVerifier } from '#/lib/documents/realtime/drive.server'
import { parseClientControlMessage } from '#/lib/documents/realtime/protocol'
import { realtimePolicy } from '#/lib/documents/realtime/policy'
import type { DocumentCapabilities } from '#/lib/documents/realtime/capabilities'

/**
 * Per-socket state persisted with the WebSocket itself. Hibernation discards
 * every in-memory field, so anything needed after a wake-up must live here.
 * The admitted shape is unchanged from query-ticket auth, so sockets
 * authenticated before a deploy still restore correctly.
 */
interface SocketAttachment {
  adapterId: string
  userId: string
  capabilities: DocumentCapabilities
}

/**
 * A socket accepted without a query ticket, waiting for its first-message
 * `hello`. The ticket itself is never persisted — only the deadline is.
 */
interface PendingAttachment {
  state: 'pending' | 'authenticating'
  adapterId: string
  /** Epoch milliseconds by which the hello must arrive. */
  deadline: number
}

const socketTag = 'room'
/** Measures text frames in UTF-8 bytes, not UTF-16 code units. */
const textEncoder = new TextEncoder()
/** Storage key for the last time the room saw a join or a save. */
const lastActiveKey = 'lastActiveAt'
/** Storage key for the next scheduled Drive revalidation. */
const revalidationAtKey = 'revalidationAt'

function isAdmittedAttachment(value: unknown): value is SocketAttachment {
  if (!value || typeof value !== 'object') return false
  const attachment = value as Record<string, unknown>
  return (
    typeof attachment.adapterId === 'string' &&
    typeof attachment.userId === 'string' &&
    !!attachment.capabilities &&
    typeof attachment.capabilities === 'object'
  )
}

function isPendingAttachment(value: unknown): value is PendingAttachment {
  if (!value || typeof value !== 'object') return false
  const attachment = value as Record<string, unknown>
  return (
    (attachment.state === 'pending' || attachment.state === 'authenticating') &&
    typeof attachment.adapterId === 'string' &&
    typeof attachment.deadline === 'number'
  )
}

/**
 * One Durable Object per Drive fileId. Thin adapter between hibernated
 * WebSockets and `DocumentRoom`: it verifies the join ticket through the
 * room, revalidates Drive capabilities on an alarm, and keeps all room logic
 * in `DocumentRoom`.
 *
 * Authentication is first-message: a socket upgrade carries only the fileId,
 * and the client proves itself with the `hello` control message. Legacy
 * query-param tickets are still honored up front during the transition.
 *
 * Everything here is written to survive hibernation: no `setInterval`, no
 * `waitUntil`, and no in-memory map that outlives a socket. Revalidation and
 * authentication deadlines share the single `storage.setAlarm` schedule, so
 * an idle room costs nothing and a room with clients wakes only when work is
 * due instead of staying resident.
 */
export class DocumentRealtimeDO extends DurableObject {
  private readonly fileId: string
  private readonly createRoom: () => DocumentRoom
  private room?: DocumentRoom
  /** Frames that arrived before the socket's attachment was written. */
  private readonly pendingFrames = new Map<
    WorkersWebSocket,
    Array<string | ArrayBuffer>
  >()
  constructor(ctx: DurableObjectState, env: Cloudflare.Env) {
    super(ctx, env)
    this.fileId = ctx.id.name ?? ctx.id.toString()
    const verifier = createDriveVerifier(env, env.OAUTH_PROXY_URL)
    // Rebuilt on demand: the room holds Yjs docs and verdicts that must not
    // outlive a hibernation, and constructing it eagerly on every wake-up
    // would pay for state no event needs.
    this.createRoom = () =>
      new DocumentRoom({
        fileId: this.fileId,
        secret: env.BETTER_AUTH_SECRET,
        verifier,
        onCapabilitiesChanged: (adapterId, capabilities) =>
          this.persistCapabilities(adapterId, capabilities),
      })
  }

  /**
   * Writes revalidated capabilities back onto the socket attachment. Without
   * this a wake-up rebuilds the client from the ticket-time snapshot, silently
   * restoring a downgraded or revoked user's original rights.
   */
  private persistCapabilities(
    adapterId: string,
    capabilities: DocumentCapabilities,
  ): void {
    for (const ws of this.ctx.getWebSockets(socketTag)) {
      const attachment = ws.deserializeAttachment()
      if (
        !isAdmittedAttachment(attachment) ||
        attachment.adapterId !== adapterId
      )
        continue
      // Revalidation runs every minute; skip the write when nothing changed.
      const current = attachment.capabilities
      if (
        current.view === capabilities.view &&
        current.edit === capabilities.edit &&
        current.comment === capabilities.comment
      )
        continue
      ws.serializeAttachment({ ...attachment, capabilities })
    }
  }
  private getRoom(): DocumentRoom {
    if (!this.room) {
      this.room = this.createRoom()
      for (const ws of this.ctx.getWebSockets(socketTag)) {
        const attachment = ws.deserializeAttachment()
        if (isAdmittedAttachment(attachment)) this.room.restore(ws, attachment)
        else if (isPendingAttachment(attachment)) {
          // A wake-up loses any in-flight verification, so an authenticating
          // socket can never complete admission; fail closed. A pending
          // socket whose deadline passed while hibernated is equally dead.
          if (attachment.state === 'authenticating') {
            ws.close(4401, 'authentication interrupted')
            ws.serializeAttachment(null)
          } else if (attachment.deadline <= Date.now()) {
            ws.close(4401, 'authentication timeout')
            ws.serializeAttachment(null)
          }
        } else
          console.warn('[realtime] socket without a valid attachment; skipping')
      }
    }
    return this.room
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket')
      return new Response('Expected a WebSocket upgrade request.', {
        status: 400,
      })
    const url = new URL(request.url)
    const fileId = url.searchParams.get('fileId')
    // Legacy clients still send the ticket as a query parameter; current
    // clients authenticate with the first message instead.
    const ticket = url.searchParams.get('ticket')
    if (!fileId || fileId !== this.fileId)
      return new Response('fileId does not match this room.', { status: 400 })

    const pair = new WebSocketPair()
    const [client, server] = Object.values(pair)

    if (!ticket) {
      // Bound pending connections so an unauthenticated client cannot
      // accumulate sockets that each hold an alarm deadline.
      const pendingCount = this.ctx
        .getWebSockets(socketTag)
        .filter((ws) => isPendingAttachment(ws.deserializeAttachment())).length
      if (pendingCount >= realtimePolicy.maxPendingConnections)
        return new Response('Too many pending connections.', { status: 429 })
      // First-message authentication: accept now and admit only after a
      // valid hello. The pending attachment is written synchronously after
      // accept, so no frame can arrive in the gap, and the shared alarm
      // enforces the authentication deadline.
      this.ctx.acceptWebSocket(server, [socketTag])
      const pending: PendingAttachment = {
        state: 'pending',
        adapterId: crypto.randomUUID(),
        deadline: Date.now() + realtimePolicy.authTimeoutMs,
      }
      server.serializeAttachment(pending)
      await this.armAlarm()
      return new Response(null, {
        status: 101,
        webSocket: client,
      } as unknown as ResponseInit)
    }

    // Legacy path: the query ticket is verified before the upgrade completes.
    const room = this.getRoom()

    // Accept before anything sends: the runtime rejects send() on a socket
    // that has not been accepted, and admission replies with `admitted`.
    this.ctx.acceptWebSocket(server, [socketTag])

    const adapterId = crypto.randomUUID()
    const admitted = await room.admit(
      {
        id: adapterId,
        send: (data) => server.send(data),
        close: (code, reason) => server.close(code, reason),
      },
      ticket,
    )
    if (!admitted)
      return new Response(null, {
        status: 101,
        webSocket: client,
      } as unknown as ResponseInit)

    const admittedClient = room.client(adapterId)
    if (!admittedClient) {
      console.warn('[realtime] admission lost; closing socket 1011')
      server.close(1011, 'admission lost')
      return new Response(null, {
        status: 101,
        webSocket: client,
      } as unknown as ResponseInit)
    }
    const attachment: SocketAttachment = {
      adapterId,
      userId: admittedClient.userId,
      capabilities: admittedClient.capabilities,
    }
    server.serializeAttachment(attachment)
    await this.flushPendingFrames(server, attachment)
    const now = await this.markActive()
    await this.scheduleRevalidation(now, now)
    return new Response(null, {
      status: 101,
      webSocket: client,
    } as unknown as ResponseInit)
  }

  async webSocketMessage(
    ws: WorkersWebSocket,
    message: string | ArrayBuffer,
  ): Promise<void> {
    const attachment = ws.deserializeAttachment()
    if (isAdmittedAttachment(attachment)) {
      const room = this.getRoom()
      const data =
        typeof message === 'string' ? message : new Uint8Array(message)
      if (!room.hasClient(attachment.adapterId)) {
        // The socket is attached but the room could not rebuild it; without
        // this the frame is dropped and the client sees an unexplained stall.
        console.warn('[realtime] frame for an unknown adapter; dropping')
        return
      }
      const controlType = room.receive(attachment.adapterId, data)
      // A save may have changed the ACL; it also means the room is active, so
      // keep revalidation on the fast cadence and re-arm for the next pass.
      if (controlType === 'publication') {
        const now = await this.markActive()
        await this.scheduleRevalidation(now, now)
      }
      return
    }
    if (isPendingAttachment(attachment)) {
      await this.handlePendingMessage(ws, attachment, message)
      return
    }
    // Messages can arrive between acceptWebSocket and serializeAttachment on
    // the legacy path. Dropping them would lose the client's opening sync
    // step, so hold the frame until the attachment lands.
    const buffered = this.pendingFrames.get(ws)
    if (buffered) buffered.push(message)
    else this.pendingFrames.set(ws, [message])
  }

  /**
   * First-message authentication for a socket accepted without a query
   * ticket. The first frame must be the version-1 hello; anything else, or a
   * hello that misses the deadline, closes the socket with 4401. Pending
   * sockets never reach the room, so they cannot receive broadcasts,
   * awareness, or buffered updates.
   */
  private async handlePendingMessage(
    ws: WorkersWebSocket,
    attachment: PendingAttachment,
    message: string | ArrayBuffer,
  ): Promise<void> {
    // Bound the first-message size so a malicious client cannot send an
    // arbitrarily large frame before authentication. Text frames are measured
    // in UTF-8 bytes rather than UTF-16 code units, so a multibyte hello
    // cannot slip past the cap.
    const size =
      typeof message === 'string'
        ? textEncoder.encode(message).byteLength
        : message.byteLength
    if (size > realtimePolicy.maxFirstMessageBytes) {
      ws.close(4401, 'first message too large')
      ws.serializeAttachment(null)
      await this.armAlarm()
      return
    }
    const room = this.getRoom()
    // The rebuild inside getRoom may have expired this socket; re-read it.
    const current = ws.deserializeAttachment()
    if (
      !isPendingAttachment(current) ||
      current.state !== 'pending' ||
      current.adapterId !== attachment.adapterId
    )
      return
    // Alarm delivery can be delayed, so the deadline is checked on receipt
    // as well as in the alarm handler.
    if (current.deadline <= Date.now()) {
      ws.close(4401, 'authentication timeout')
      ws.serializeAttachment(null)
      await this.armAlarm()
      return
    }
    const hello =
      typeof message === 'string'
        ? parseClientControlMessage(message)
        : undefined
    if (!hello || hello.type !== 'hello') {
      ws.close(4401, 'expected hello')
      ws.serializeAttachment(null)
      await this.armAlarm()
      return
    }
    // Transition synchronously so frames arriving during verification cannot
    // slip through as a second authentication attempt.
    ws.serializeAttachment({ ...current, state: 'authenticating' })
    try {
      await this.authenticate(ws, room, current.adapterId, hello.ticket)
    } catch {
      // An unexpected failure inside authenticate (e.g. room.admit throwing)
      // must not leave the socket stuck in 'authenticating'. Close it cleanly
      // and rearm the alarm so the deadline sweep can proceed.
      try {
        ws.close(4401, 'authentication failed')
      } catch {
        // The socket is already torn down.
      }
      try {
        ws.serializeAttachment(null)
      } catch {
        // The socket is already torn down.
      }
      await this.armAlarm()
    }
  }

  /**
   * Verifies the hello ticket and admits the socket. The attachment is
   * persisted inside admit's onRegistered callback — before `admitted` goes
   * out — so frames the client sends in response already find their session
   * restored. The callback first confirms the socket is still open and still
   * holds its matching 'authenticating' attachment: a socket that
   * disconnected during verification must not be resurrected by the
   * completion, attachment and alarm included. A socket that closed during
   * verification is unregistered here rather than left behind as a ghost
   * participant.
   */
  private async authenticate(
    ws: WorkersWebSocket,
    room: DocumentRoom,
    adapterId: string,
    ticket: string,
  ): Promise<void> {
    const admitted = await room.admit(
      {
        id: adapterId,
        send: (data) => ws.send(data),
        close: (code, reason) => ws.close(code, reason),
      },
      ticket,
      (client) => {
        // webSocketClose may already have cleared the attachment and deleted
        // the alarm while the Drive check was in flight; writing now would
        // restore both on a dead socket. Persist only while the socket is
        // still open and still holds the matching 'authenticating'
        // attachment.
        const current = ws.deserializeAttachment()
        if (
          ws.readyState !== WebSocket.OPEN ||
          !isPendingAttachment(current) ||
          current.state !== 'authenticating' ||
          current.adapterId !== adapterId
        )
          return
        try {
          ws.serializeAttachment({
            adapterId,
            userId: client.userId,
            capabilities: client.capabilities,
          })
        } catch {
          // The socket closed between the check and the write; the guard
          // below unregisters the client.
        }
      },
    )
    if (!admitted) {
      try {
        ws.serializeAttachment(null)
      } catch {
        // The socket is already torn down.
      }
      await this.armAlarm()
      return
    }
    const current = ws.deserializeAttachment()
    if (!isAdmittedAttachment(current) || current.adapterId !== adapterId) {
      room.remove(adapterId)
      return
    }
    const now = await this.markActive()
    await this.scheduleRevalidation(now, now)
  }

  async webSocketClose(ws: WorkersWebSocket): Promise<void> {
    await this.forget(ws)
  }

  async webSocketError(ws: WorkersWebSocket): Promise<void> {
    await this.forget(ws)
  }

  /**
   * Wakes for whichever comes first: the next Drive revalidation or the
   * earliest pending authentication deadline. Only the work that is due runs,
   * then the alarm is recomputed — an alarm that finds nothing left to do
   * stops rearming, which is what lets the object hibernate.
   */
  async alarm(): Promise<void> {
    const sockets = this.ctx.getWebSockets(socketTag)
    if (sockets.length === 0) return
    const now = Date.now()
    const room = this.getRoom()
    // Close pending sockets whose authentication deadline passed. A rebuild
    // inside getRoom already expired stale ones after a wake-up.
    for (const ws of sockets) {
      const attachment = ws.deserializeAttachment()
      if (
        isPendingAttachment(attachment) &&
        attachment.state === 'pending' &&
        attachment.deadline <= now
      ) {
        ws.close(4401, 'authentication timeout')
        ws.serializeAttachment(null)
      }
    }
    const revalidationAt = await this.ctx.storage.get<number>(revalidationAtKey)
    if (room.clientCount() > 0) {
      // An alarm armed early for an authentication deadline must not trigger
      // — or postpone — a Drive pass that is not due yet.
      if (revalidationAt === undefined || revalidationAt <= now) {
        await room.revalidate()
        await this.ctx.storage.put(
          revalidationAtKey,
          now + (await this.revalidationDelayMs(now)),
        )
      }
    } else if (revalidationAt !== undefined) {
      await this.ctx.storage.delete(revalidationAtKey)
    }
    await this.armAlarm()
  }

  /** Replays frames held while the socket had no attachment yet. */
  private async flushPendingFrames(
    ws: WorkersWebSocket,
    attachment: SocketAttachment,
  ): Promise<void> {
    const frames = this.pendingFrames.get(ws)
    if (!frames) return
    this.pendingFrames.delete(ws)
    const room = this.getRoom()
    for (const frame of frames)
      room.receive(
        attachment.adapterId,
        typeof frame === 'string' ? frame : new Uint8Array(frame),
      )
  }

  private async forget(ws: WorkersWebSocket): Promise<void> {
    // getWebSockets can still return a socket that is mid-close, so drop its
    // attachment to keep it from being rebuilt as a live client.
    this.pendingFrames.delete(ws)
    const attachment = ws.deserializeAttachment()
    if (isAdmittedAttachment(attachment) || isPendingAttachment(attachment)) {
      this.room?.remove(attachment.adapterId)
    }
    ws.serializeAttachment(null)
    const remaining = this.ctx.getWebSockets(socketTag).filter((s) => {
      if (s === ws || s.readyState !== WebSocket.OPEN) return false
      const other = s.deserializeAttachment()
      return isAdmittedAttachment(other) || isPendingAttachment(other)
    })
    if (remaining.length === 0) {
      await this.ctx.storage.deleteAlarm()
      await this.ctx.storage.delete(revalidationAtKey)
      this.room = undefined
    }
  }

  /**
   * Arms the single storage alarm at the earlier of the next Drive
   * revalidation and the earliest hello deadline among sockets still waiting
   * for their first message. Both are recomputed from persisted state, so a
   * stream of pending connections can neither postpone revalidation nor
   * trigger extra Drive calls. Sockets mid-verification are excluded: their
   * hello already arrived, so their deadline must not be scheduled.
   *
   * A room restored from a previous deployment can hold admitted sockets and
   * a valid alarm without the `revalidationAt` key. When that key is missing
   * but admitted sockets remain, the schedule is initialized from the
   * existing alarm (or a bounded replacement) so a failed pending auth cannot
   * compute Infinity and erase revalidation for live clients.
   */
  private async armAlarm(): Promise<void> {
    const sockets = this.ctx.getWebSockets(socketTag)
    let revalidationAt = await this.ctx.storage.get<number>(revalidationAtKey)
    if (revalidationAt === undefined) {
      const hasAdmitted = sockets.some((ws) =>
        isAdmittedAttachment(ws.deserializeAttachment()),
      )
      if (hasAdmitted) {
        const existing = await this.ctx.storage.getAlarm()
        revalidationAt =
          existing ?? Date.now() + realtimePolicy.revalidationIntervalMs
        await this.ctx.storage.put(revalidationAtKey, revalidationAt)
      }
    }
    let at = revalidationAt ?? Infinity
    for (const ws of sockets) {
      const attachment = ws.deserializeAttachment()
      // Only sockets still waiting for their hello are bound by the auth
      // deadline. An 'authenticating' socket is inside the Drive check, which
      // keeps the object resident on its own; scheduling its deadline would
      // rearm the alarm in the past once verification outlasts it, waking the
      // object in a tight loop. No separate verification alarm is needed: the
      // in-flight check cannot hibernate, and a wake-up rebuild fails closed
      // by closing authenticating sockets.
      if (
        isPendingAttachment(attachment) &&
        attachment.state === 'pending' &&
        attachment.deadline < at
      )
        at = attachment.deadline
    }
    if (at === Infinity) await this.ctx.storage.deleteAlarm()
    else await this.ctx.storage.setAlarm(at)
  }

  /**
   * Schedules the next Drive revalidation, never pushing an already
   * scheduled pass back: a burst of joins must not starve it.
   *
   * `lastActive` is the timestamp the caller has just recorded, which spares
   * a storage read on the join and publication paths.
   */
  private async scheduleRevalidation(
    now = Date.now(),
    lastActive?: number,
  ): Promise<void> {
    const at = now + (await this.revalidationDelayMs(now, lastActive))
    const stored = await this.ctx.storage.get<number>(revalidationAtKey)
    await this.ctx.storage.put(
      revalidationAtKey,
      stored === undefined ? at : Math.min(stored, at),
    )
    await this.armAlarm()
  }

  /**
   * Fast cadence while the room is active, slow cadence once it has been
   * quiet. Saves already trigger a revalidation through the publication hint,
   * so the timer only needs to catch ACL changes that arrive without a save.
   */
  private async revalidationDelayMs(
    now = Date.now(),
    lastActive?: number,
  ): Promise<number> {
    const active =
      lastActive ?? (await this.ctx.storage.get<number>(lastActiveKey))
    if (active === undefined) return realtimePolicy.revalidationIntervalMs
    const idleFor = now - active
    return idleFor >= realtimePolicy.idleAfterMs
      ? realtimePolicy.idleRevalidationIntervalMs
      : realtimePolicy.revalidationIntervalMs
  }

  /**
   * Records activity so revalidation can back off once the room goes quiet.
   * Returns the recorded timestamp so callers can arm the alarm without
   * reading it back.
   */
  private async markActive(): Promise<number> {
    const now = Date.now()
    await this.ctx.storage.put(lastActiveKey, now)
    return now
  }
}
