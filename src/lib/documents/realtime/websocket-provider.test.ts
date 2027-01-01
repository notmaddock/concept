import { applyUpdate, Doc, encodeStateAsUpdate } from 'yjs'
import {
  applyAwarenessUpdate,
  encodeAwarenessUpdate,
  Awareness,
} from 'y-protocols/awareness'
import * as decoding from 'lib0/decoding'
import * as encoding from 'lib0/encoding'
import { writeUpdate } from 'y-protocols/sync'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { realtimePolicy } from './policy'
import {
  TicketRequestError,
  WebSocketRealtimeProvider,
} from './websocket-provider'
import type { DocumentCapabilities } from './capabilities'
import type { RealtimeHandle } from './realtime'
import type { RealtimeTicket, WebSocketLike } from './websocket-provider'

const handle = { storage: 'google-drive' as const, fileId: 'file-1' }

const editable: DocumentCapabilities = {
  view: true,
  edit: true,
  comment: false,
}
const viewOnly: DocumentCapabilities = {
  view: true,
  edit: false,
  comment: false,
}

class FakeSocket implements WebSocketLike {
  binaryType = 'blob'
  sent: (string | ArrayBuffer | Uint8Array)[] = []
  closed = false
  onopen: (() => void) | null = null
  onmessage: ((event: { data: unknown }) => void) | null = null
  onclose:
    | ((event: { code?: number; reason?: string; wasClean?: boolean }) => void)
    | null = null
  onerror: ((event: unknown) => void) | null = null

  send(data: string | ArrayBuffer | Uint8Array) {
    this.sent.push(data)
  }

  close(code?: number) {
    if (this.closed) return
    this.closed = true
    this.onclose?.({ code, wasClean: true })
  }

  open() {
    this.onopen?.()
  }

  receive(data: string | Uint8Array) {
    this.onmessage?.({ data })
  }

  serverClose(code = 1006) {
    this.closed = true
    this.onclose?.({ code, wasClean: false })
  }
}

const updateFrame = (update: Uint8Array) => {
  const encoder = encoding.createEncoder()
  writeUpdate(encoder, update)
  return encoding.toUint8Array(encoder)
}

const binaryFrames = (socket: FakeSocket) =>
  socket.sent.filter((data): data is Uint8Array => typeof data !== 'string')

const updateFrames = (socket: FakeSocket) =>
  binaryFrames(socket).filter((frame) => frame[0] === 2)

/** The provider's queue of local updates waiting for the next flush. */
const pendingOf = (provider: WebSocketRealtimeProvider) =>
  (provider as unknown as { pendingUpdates: Uint8Array[] }).pendingUpdates

const flush = async () => {
  for (let index = 0; index < 20; index++) await Promise.resolve()
}

function setup(options?: {
  ticket?: RealtimeTicket
  fetchTicket?: (handle: RealtimeHandle) => Promise<RealtimeTicket>
}) {
  const sockets: FakeSocket[] = []
  const urls: string[] = []
  const ticket: RealtimeTicket = options?.ticket ?? {
    ticket: 'ticket-1',
    expiresAt: Date.now() + realtimePolicy.ticketTtlMs,
    capabilities: editable,
  }
  const fetchTicket = options?.fetchTicket ?? vi.fn(async () => ticket)
  const createSocket = (url: string) => {
    urls.push(url)
    const socket = new FakeSocket()
    sockets.push(socket)
    return socket
  }
  const provider = new WebSocketRealtimeProvider(handle, {
    fetchTicket,
    createSocket,
  })
  return { provider, sockets, urls, fetchTicket, ticket }
}

const admit = (
  socket: FakeSocket,
  capabilities: DocumentCapabilities = editable,
) => socket.receive(JSON.stringify({ type: 'admitted', capabilities }))

const providers: WebSocketRealtimeProvider[] = []

afterEach(() => {
  vi.useRealTimers()
  for (const provider of providers.splice(0)) provider.close()
})

const tracked = (provider: WebSocketRealtimeProvider) => {
  providers.push(provider)
  return provider
}

describe('WebSocketRealtimeProvider', () => {
  it('keeps the ticket out of the URL and sends it only in the opening hello', async () => {
    const { provider, sockets, urls } = setup()
    tracked(provider)
    provider.connect()
    await flush()
    expect(urls[0]).toContain(`fileId=${handle.fileId}`)
    expect(urls[0]).not.toContain('ticket')
    const socket = sockets[0]
    socket.open()
    expect(socket.sent).toEqual([
      JSON.stringify({ type: 'hello', protocol: 1, ticket: 'ticket-1' }),
    ])
  })

  it('sends no sync or awareness frames before admission', async () => {
    vi.useFakeTimers()
    const { provider, sockets } = setup()
    tracked(provider)
    const doc = new Doc()
    provider.attach(doc)
    provider.connect()
    await flush()
    const socket = sockets[0]
    socket.open()
    doc.getMap('metadata').set('early', 1)
    await vi.advanceTimersByTimeAsync(realtimePolicy.updateIntervalMs * 4)
    // Only the hello has gone out; nothing else may precede admission.
    expect(socket.sent).toEqual([
      JSON.stringify({ type: 'hello', protocol: 1, ticket: 'ticket-1' }),
    ])
  })

  it('sends hello on open, sync step1 + awareness on admitted, and applies incoming updates', async () => {
    const { provider, sockets } = setup()
    tracked(provider)
    const doc = new Doc()
    provider.attach(doc)
    provider.connect()
    await flush()
    expect(sockets).toHaveLength(1)
    expect(sockets[0].sent).toHaveLength(0)
    const socket = sockets[0]
    socket.open()
    expect(socket.sent[0]).toBe(
      JSON.stringify({ type: 'hello', protocol: 1, ticket: 'ticket-1' }),
    )
    admit(socket)
    expect(provider.getState().status).toBe('connected')
    expect(provider.getState().capabilities).toEqual(editable)
    const frames = binaryFrames(socket)
    expect(frames.some((frame) => frame[0] === 0)).toBe(true) // sync step1
    expect(frames.some((frame) => frame[0] === 3)).toBe(true) // awareness
    const remote = new Doc()
    remote.getMap('metadata').set('name', 'from-remote')
    socket.receive(updateFrame(encodeStateAsUpdate(remote)))
    expect(doc.getMap('metadata').get('name')).toBe('from-remote')
  })

  it('batches local doc updates into one merged update frame after updateIntervalMs', async () => {
    vi.useFakeTimers()
    const { provider, sockets } = setup()
    tracked(provider)
    const doc = new Doc()
    provider.attach(doc)
    provider.connect()
    await flush()
    const socket = sockets[0]
    socket.open()
    admit(socket)
    expect(updateFrames(socket)).toHaveLength(0)
    doc.getMap('metadata').set('a', 1)
    doc.getMap('metadata').set('b', 2)
    expect(updateFrames(socket)).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(realtimePolicy.updateIntervalMs)
    const frames = updateFrames(socket)
    expect(frames).toHaveLength(1)
    const decoder = decoding.createDecoder(frames[0])
    decoding.readVarUint(decoder) // message type
    const merged = new Doc()
    applyUpdate(merged, decoding.readVarUint8Array(decoder))
    expect(merged.getMap('metadata').get('a')).toBe(1)
    expect(merged.getMap('metadata').get('b')).toBe(2)
  })

  it('does not send update frames when capabilities are view-only', async () => {
    vi.useFakeTimers()
    const { provider, sockets } = setup()
    tracked(provider)
    const doc = new Doc()
    provider.attach(doc)
    provider.connect()
    await flush()
    const socket = sockets[0]
    socket.open()
    admit(socket, viewOnly)
    doc.getMap('metadata').set('x', 1)
    await vi.advanceTimersByTimeAsync(realtimePolicy.updateIntervalMs * 4)
    expect(updateFrames(socket)).toHaveLength(0)
  })

  it('sets status revoked on revoked message and stops updates and reconnects', async () => {
    vi.useFakeTimers()
    const { provider, sockets } = setup()
    tracked(provider)
    let notified = 0
    provider.subscribe(() => notified++)
    const doc = new Doc()
    provider.attach(doc)
    provider.connect()
    await flush()
    const socket = sockets[0]
    socket.open()
    admit(socket)
    socket.receive(JSON.stringify({ type: 'revoked', capabilities: viewOnly }))
    expect(provider.getState().status).toBe('revoked')
    expect(provider.getState().capabilities).toEqual(viewOnly)
    expect(notified).toBeGreaterThan(0)
    doc.getMap('metadata').set('x', 1)
    await vi.advanceTimersByTimeAsync(realtimePolicy.updateIntervalMs * 4)
    expect(updateFrames(socket)).toHaveLength(0)
    socket.serverClose(4403)
    await vi.advanceTimersByTimeAsync(realtimePolicy.reconnectMaxMs * 2)
    expect(sockets).toHaveLength(1)
  })

  it('does not buffer local edits after the grant is revoked', async () => {
    vi.useFakeTimers()
    const { provider, sockets } = setup()
    tracked(provider)
    const doc = new Doc()
    provider.attach(doc)
    provider.connect()
    await flush()
    sockets[0].open()
    admit(sockets[0])
    sockets[0].receive(
      JSON.stringify({ type: 'revoked', capabilities: viewOnly }),
    )
    expect(provider.getState().status).toBe('revoked')

    // No flush and no reconnect is coming, so these edits would sit in the
    // queue for the life of the tab.
    doc.getMap('metadata').set('after-revocation', 1)
    expect(pendingOf(provider)).toHaveLength(0)
  })

  it('reconnects with backoff and reuses the cached ticket while unexpired', async () => {
    vi.useFakeTimers()
    const { provider, sockets, urls, fetchTicket } = setup()
    tracked(provider)
    provider.connect()
    await flush()
    const socket = sockets[0]
    socket.open()
    admit(socket)
    expect(fetchTicket).toHaveBeenCalledTimes(1)
    socket.serverClose()
    expect(provider.getState().status).toBe('disconnected')
    await vi.advanceTimersByTimeAsync(realtimePolicy.reconnectBaseMs)
    expect(sockets).toHaveLength(2)
    expect(fetchTicket).toHaveBeenCalledTimes(1)
    expect(urls[1]).toContain(`fileId=${handle.fileId}`)
    expect(urls[1]).not.toContain('ticket=')
    sockets[1].open()
    admit(sockets[1])
    expect(provider.getState().status).toBe('connected')
  })

  it('fails silently to disconnected when the ticket fetch fails', async () => {
    const fetchTicket = vi.fn(async () => {
      throw new Error('ticket endpoint down')
    })
    const { provider, sockets } = setup({ fetchTicket })
    tracked(provider)
    provider.connect()
    await flush()
    expect(provider.getState().status).toBe('disconnected')
    expect(sockets).toHaveLength(0)
  })

  it('stops retrying when the ticket endpoint refuses permanently', async () => {
    vi.useFakeTimers()
    const fetchTicket = vi.fn(async () => {
      throw new TicketRequestError(403, 'no drive access')
    })
    const { provider, sockets } = setup({ fetchTicket })
    tracked(provider)
    provider.connect()
    await flush()
    expect(provider.getState().status).toBe('disconnected')
    expect(sockets).toHaveLength(0)
    expect(fetchTicket).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(realtimePolicy.reconnectMaxMs * 3)
    expect(sockets).toHaveLength(0)
    expect(fetchTicket).toHaveBeenCalledOnce()
  })

  it('keeps retrying when the ticket endpoint fails transiently', async () => {
    vi.useFakeTimers()
    const fetchTicket = vi.fn(async () => {
      throw new Error('down')
    })
    const { provider, sockets } = setup({ fetchTicket })
    tracked(provider)
    provider.connect()
    await flush()
    expect(provider.getState().status).toBe('disconnected')
    expect(sockets).toHaveLength(0)
    expect(fetchTicket).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(realtimePolicy.reconnectBaseMs)
    expect(fetchTicket.mock.calls.length).toBeGreaterThanOrEqual(2)
    expect(sockets).toHaveLength(0)
  })

  it('keeps retrying when the ticket endpoint fails with a server error', async () => {
    vi.useFakeTimers()
    const fetchTicket = vi.fn(async () => {
      throw new TicketRequestError(500, 'server error')
    })
    const { provider, sockets } = setup({ fetchTicket })
    tracked(provider)
    provider.connect()
    await flush()
    expect(provider.getState().status).toBe('disconnected')
    await vi.advanceTimersByTimeAsync(realtimePolicy.reconnectBaseMs)
    expect(fetchTicket.mock.calls.length).toBeGreaterThanOrEqual(2)
    expect(sockets).toHaveLength(0)
  })

  it('retries once with a fresh ticket after a 4401 close', async () => {
    vi.useFakeTimers()
    const { provider, sockets, fetchTicket } = setup()
    tracked(provider)
    provider.connect()
    await flush()
    expect(sockets).toHaveLength(1)
    const socket = sockets[0]
    socket.open()
    admit(socket)
    expect(provider.getState().status).toBe('connected')
    expect(fetchTicket).toHaveBeenCalledTimes(1)

    // An invalid ticket also covers clock skew and a rotated secret, so the
    // client drops the cached ticket and tries again rather than giving up.
    socket.serverClose(4401)
    expect(provider.getState().status).toBe('disconnected')
    await vi.advanceTimersByTimeAsync(realtimePolicy.reconnectBaseMs)
    expect(fetchTicket).toHaveBeenCalledTimes(2)
    expect(sockets).toHaveLength(2)
    sockets[1].open()
    admit(sockets[1])
    expect(provider.getState().status).toBe('connected')
  })

  it('gives up after a second 4401 close within the same session', async () => {
    vi.useFakeTimers()
    const { provider, sockets, fetchTicket } = setup()
    tracked(provider)
    provider.connect()
    await flush()
    sockets[0].open()
    admit(sockets[0])

    sockets[0].serverClose(4401)
    await vi.advanceTimersByTimeAsync(realtimePolicy.reconnectBaseMs)
    expect(sockets).toHaveLength(2)
    sockets[1].open()
    admit(sockets[1])

    // The one-shot retry is spent, so a second rejection ends the loop instead
    // of hammering the server every backoff tick.
    sockets[1].serverClose(4401)
    await vi.advanceTimersByTimeAsync(realtimePolicy.reconnectMaxMs * 3)
    expect(sockets).toHaveLength(2)
    expect(fetchTicket).toHaveBeenCalledTimes(2)
    expect(provider.getState().status).toBe('disconnected')

    // An explicit connect starts a new session and may try again.
    provider.connect()
    await flush()
    expect(fetchTicket).toHaveBeenCalledTimes(3)
    expect(sockets).toHaveLength(3)
  })

  it('sets status revoked with cleared capabilities after a 4403 close', async () => {
    vi.useFakeTimers()
    const { provider, sockets, fetchTicket } = setup()
    tracked(provider)
    provider.connect()
    await flush()
    const socket = sockets[0]
    socket.open()
    admit(socket)
    expect(provider.getState().status).toBe('connected')
    expect(provider.getState().capabilities).toEqual(editable)

    // A 4403 close without a prior 'revoked' message (e.g. the control frame
    // was lost) must still clear stale capabilities and mark the state revoked.
    socket.serverClose(4403)
    expect(provider.getState().status).toBe('revoked')
    expect(provider.getState().capabilities).toEqual({
      view: false,
      edit: false,
      comment: false,
    })
    await vi.advanceTimersByTimeAsync(realtimePolicy.reconnectMaxMs * 3)
    expect(sockets).toHaveLength(1)
    expect(fetchTicket).toHaveBeenCalledTimes(1)
  })

  it('clears stale capabilities when a reconnect is denied with 4403', async () => {
    vi.useFakeTimers()
    const { provider, sockets } = setup()
    tracked(provider)
    const doc = new Doc()
    provider.attach(doc)
    provider.connect()
    await flush()

    // First session: admitted with edit capabilities.
    const first = sockets[0]
    first.open()
    admit(first, editable)
    expect(provider.getState().status).toBe('connected')
    expect(provider.getState().capabilities).toEqual(editable)

    // The socket drops; the provider schedules a reconnect.
    first.serverClose()
    expect(provider.getState().status).toBe('disconnected')
    // Stale capabilities from the previous session are still present.
    expect(provider.getState().capabilities).toEqual(editable)

    // Reconnect attempt: the server denies admission. It sends 'revoked'
    // with all capabilities disabled, then closes with 4403.
    await vi.advanceTimersByTimeAsync(realtimePolicy.reconnectBaseMs)
    expect(sockets).toHaveLength(2)
    const second = sockets[1]
    second.open()
    second.receive(
      JSON.stringify({
        type: 'revoked',
        capabilities: { view: false, edit: false, comment: false },
      }),
    )
    second.serverClose(4403)

    // The provider must not retain the stale edit permission from the
    // previous session.
    expect(provider.getState().status).toBe('revoked')
    expect(provider.getState().capabilities).toEqual({
      view: false,
      edit: false,
      comment: false,
    })

    // No further reconnects are scheduled.
    await vi.advanceTimersByTimeAsync(realtimePolicy.reconnectMaxMs * 3)
    expect(sockets).toHaveLength(2)

    // Local edits after revocation are not buffered.
    doc.getMap('metadata').set('after-denied-reconnect', 1)
    expect(pendingOf(provider)).toHaveLength(0)
  })

  it('ignores close and message events from a superseded socket', async () => {
    vi.useFakeTimers()
    const { provider, sockets } = setup()
    tracked(provider)
    const doc = new Doc()
    provider.attach(doc)
    provider.connect()
    await flush()
    const first = sockets[0]
    first.open()
    admit(first)
    expect(provider.getState().status).toBe('connected')

    // The server drops the first socket; the provider fails over to a new one.
    first.serverClose()
    await vi.advanceTimersByTimeAsync(realtimePolicy.reconnectBaseMs)
    expect(sockets).toHaveLength(2)
    const second = sockets[1]
    second.open()
    admit(second)
    expect(provider.getState().status).toBe('connected')

    // A delayed close from the superseded socket must not tear down the live
    // one or schedule another reconnect.
    first.serverClose(1006)
    expect(provider.getState().status).toBe('connected')
    await vi.advanceTimersByTimeAsync(realtimePolicy.reconnectMaxMs * 2)
    expect(sockets).toHaveLength(2)

    // A delayed frame from it must not reach the document either.
    const stale = new Doc()
    stale.getMap('metadata').set('name', 'stale')
    first.receive(updateFrame(encodeStateAsUpdate(stale)))
    expect(doc.getMap('metadata').get('name')).toBeUndefined()

    // The live socket still carries local updates.
    doc.getMap('metadata').set('name', 'live')
    await vi.advanceTimersByTimeAsync(realtimePolicy.updateIntervalMs)
    expect(updateFrames(second)).toHaveLength(1)
  })

  it('does not throw when a control hint hits a closing socket', async () => {
    vi.useFakeTimers()
    const { provider, sockets } = setup()
    tracked(provider)
    provider.connect()
    await flush()
    const socket = sockets[0]
    socket.open()
    admit(socket)
    const send = vi.spyOn(socket, 'send').mockImplementation(() => {
      throw new Error('InvalidStateError')
    })

    // A save or download must survive a socket that is already going away.
    expect(() => provider.sendCapabilities(editable)).not.toThrow()
    expect(() => provider.notifyPublication()).not.toThrow()
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('drops queued updates when the session ends for good', async () => {
    vi.useFakeTimers()
    const { provider, sockets } = setup()
    tracked(provider)
    const doc = new Doc()
    provider.attach(doc)
    provider.connect()
    await flush()
    sockets[0].open()
    admit(sockets[0])
    doc.getMap('metadata').set('queued', 1)
    expect(pendingOf(provider)).toHaveLength(1)

    provider.disconnect()
    // Nothing will ever send these: the session is over.
    expect(pendingOf(provider)).toHaveLength(0)

    // An edit with no session and no reconnect pending must not be buffered
    // for the life of the tab either.
    doc.getMap('metadata').set('after-disconnect', 1)
    expect(pendingOf(provider)).toHaveLength(0)
  })

  it('keeps queued updates while a reconnect is pending', async () => {
    vi.useFakeTimers()
    const { provider, sockets } = setup()
    tracked(provider)
    const doc = new Doc()
    provider.attach(doc)
    provider.connect()
    await flush()
    sockets[0].open()
    admit(sockets[0])
    sockets[0].serverClose()
    expect(provider.getState().status).toBe('disconnected')

    // The reconnect is already scheduled, so edits made in the gap still ship.
    doc.getMap('metadata').set('during-gap', 1)
    await vi.advanceTimersByTimeAsync(realtimePolicy.reconnectBaseMs)
    expect(sockets).toHaveLength(2)
    sockets[1].open()
    admit(sockets[1])
    await vi.advanceTimersByTimeAsync(realtimePolicy.updateIntervalMs)
    expect(updateFrames(sockets[1])).toHaveLength(1)
  })

  it('disconnects on demand and reconnects with a fresh socket', async () => {
    const { provider, sockets } = setup()
    tracked(provider)
    provider.connect()
    await flush()
    const socket = sockets[0]
    socket.open()
    admit(socket)
    expect(provider.getState().status).toBe('connected')

    provider.disconnect()
    expect(socket.closed).toBe(true)
    expect(provider.getState().status).toBe('disconnected')
    expect(provider.getState().capabilities).toEqual(editable)
    expect(provider.awareness.getStates().size).toBe(0)
    expect(provider.getState().collaborators).toEqual([])

    provider.connect()
    await flush()
    expect(sockets).toHaveLength(2)
    sockets[1].open()
    admit(sockets[1])
    expect(provider.getState().status).toBe('connected')
  })

  it('does not open a socket when disconnected during the ticket fetch', async () => {
    let resolveTicket!: (ticket: RealtimeTicket) => void
    const fetchTicket = vi.fn(
      () =>
        new Promise<RealtimeTicket>((resolve) => {
          resolveTicket = resolve
        }),
    )
    const { provider, sockets } = setup({ fetchTicket })
    tracked(provider)
    provider.connect()
    await flush()
    expect(fetchTicket).toHaveBeenCalledOnce()

    provider.disconnect()
    resolveTicket({
      ticket: 'ticket-1',
      expiresAt: Date.now() + realtimePolicy.ticketTtlMs,
      capabilities: editable,
    })
    await flush()
    expect(sockets).toHaveLength(0)
    expect(provider.getState().status).toBe('disconnected')
  })

  it('does not let a superseded attempt overwrite the current ticket', async () => {
    vi.useFakeTimers()
    // Two overlapping connection attempts race their ticket fetches. The
    // older fetch settles last; its result must not replace the newer
    // attempt's credential in the cache or on the live socket.
    const resolvers: Array<(ticket: RealtimeTicket) => void> = []
    const fetchTicket = vi.fn(
      () =>
        new Promise<RealtimeTicket>((resolve) => {
          resolvers.push(resolve)
        }),
    )
    const { provider, sockets } = setup({ fetchTicket })
    tracked(provider)

    // Attempt A starts and its fetch is in flight.
    provider.connect()
    await flush()
    expect(fetchTicket).toHaveBeenCalledTimes(1)

    // Attempt A is superseded; attempt B starts its own fetch.
    provider.disconnect()
    provider.connect()
    await flush()
    expect(fetchTicket).toHaveBeenCalledTimes(2)

    // B's fetch settles first: B's socket opens with B's ticket.
    resolvers[1]({
      ticket: 'ticket-b',
      expiresAt: Date.now() + realtimePolicy.ticketTtlMs,
      capabilities: editable,
    })
    await flush()
    expect(sockets).toHaveLength(1)
    sockets[0].open()
    expect(sockets[0].sent).toEqual([
      JSON.stringify({ type: 'hello', protocol: 1, ticket: 'ticket-b' }),
    ])

    // A's stale fetch settles late. It must not overwrite the cache: the
    // live socket already sent ticket-b, and a reconnect must not see
    // ticket-a either.
    resolvers[0]({
      ticket: 'ticket-a',
      expiresAt: Date.now() + realtimePolicy.ticketTtlMs,
      capabilities: editable,
    })
    await flush()

    // The cached ticket is still B's: force a reconnect and verify the hello
    // carries ticket-b, not the stale ticket-a.
    sockets[0].serverClose()
    await vi.advanceTimersByTimeAsync(realtimePolicy.reconnectBaseMs)
    expect(sockets).toHaveLength(2)
    sockets[1].open()
    expect(sockets[1].sent).toEqual([
      JSON.stringify({ type: 'hello', protocol: 1, ticket: 'ticket-b' }),
    ])
  })

  it('publishes a local presence state on admitted and counts remote peers', async () => {
    const { provider, sockets } = setup()
    tracked(provider)
    provider.attach(new Doc())
    provider.connect()
    await flush()
    const socket = sockets[0]
    socket.open()
    admit(socket)
    expect(provider.awareness.getLocalState()).not.toBeNull()
    // The outgoing awareness frame carries the local state, not a removal.
    const awarenessFrame = binaryFrames(socket).find((frame) => frame[0] === 3)
    expect(awarenessFrame).toBeDefined()
    const decoder = decoding.createDecoder(awarenessFrame!)
    decoding.readVarUint(decoder)
    const update = decoding.readVarUint8Array(decoder)
    const remote = new Awareness(new Doc())
    applyAwarenessUpdate(remote, update, 'test')
    expect(remote.getStates().get(provider.awareness.clientID)).not.toBeNull()

    expect(provider.getState().peers).toBe(0)
    expect(provider.getState().collaborators).toMatchObject([
      {
        clientID: provider.awareness.clientID,
        self: true,
        focusing: false,
      },
    ])
    const peerAwareness = new Awareness(new Doc())
    peerAwareness.setLocalState({
      presence: true,
      name: 'Ada',
      color: 'rgb(1, 2, 3)',
      focusing: true,
      awarenessData: { avatar: 'https://example.com/ada.png' },
    })
    const encoder = encoding.createEncoder()
    encoding.writeVarUint(encoder, 3)
    encoding.writeVarUint8Array(
      encoder,
      encodeAwarenessUpdate(peerAwareness, [peerAwareness.clientID]),
    )
    socket.receive(encoding.toUint8Array(encoder))
    expect(provider.getState().peers).toBe(1)
    expect(provider.getState().collaborators).toContainEqual({
      clientID: peerAwareness.clientID,
      self: false,
      name: 'Ada',
      color: 'rgb(1, 2, 3)',
      avatar: 'https://example.com/ada.png',
      focusing: true,
    })
  })

  it('clears remote peer awareness states on disconnect', async () => {
    const { provider, sockets } = setup()
    tracked(provider)
    provider.connect()
    await flush()
    const socket = sockets[0]
    socket.open()
    admit(socket)

    const peerAwareness = new Awareness(new Doc())
    peerAwareness.setLocalState({
      presence: true,
      name: 'Ada',
    })
    const encoder = encoding.createEncoder()
    encoding.writeVarUint(encoder, 3)
    encoding.writeVarUint8Array(
      encoder,
      encodeAwarenessUpdate(peerAwareness, [peerAwareness.clientID]),
    )
    socket.receive(encoding.toUint8Array(encoder))
    expect(provider.awareness.getStates().has(peerAwareness.clientID)).toBe(
      true,
    )
    expect(provider.getState().peers).toBe(1)

    provider.disconnect()
    expect(provider.awareness.getStates().size).toBe(0)
    expect(provider.awareness.getStates().has(peerAwareness.clientID)).toBe(
      false,
    )
    expect(provider.getState().peers).toBe(0)
    expect(provider.getState().collaborators).toEqual([])
  })

  it('detaches document and destroys awareness and awarenessDoc on close', () => {
    const { provider } = setup()
    const doc = new Doc()
    provider.attach(doc)

    const offSpy = vi.spyOn(doc, 'off')
    const awareness = provider.awareness
    const awarenessDoc = awareness.doc
    let awarenessDocDestroyed = false
    awarenessDoc.on('destroy', () => {
      awarenessDocDestroyed = true
    })

    const awarenessDestroySpy = vi.spyOn(awareness, 'destroy')

    provider.close()

    expect(offSpy).toHaveBeenCalledWith('update', expect.any(Function))
    expect(awarenessDestroySpy).toHaveBeenCalled()
    expect(awarenessDocDestroyed).toBe(true)

    doc.getText('content').insert(0, 'hello')
  })
})
