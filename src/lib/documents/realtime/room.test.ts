import { describe, expect, it, vi } from 'vitest'
import * as decoding from 'lib0/decoding'
import * as encoding from 'lib0/encoding'
import { Doc, applyUpdate, encodeStateAsUpdate } from 'yjs'
import { writeSyncStep1, writeUpdate } from 'y-protocols/sync'
import { encodeAwarenessUpdate, Awareness } from 'y-protocols/awareness'
import { DocumentRoom } from './room'
import { signRealtimeTicket } from './ticket'
import { encodeControlMessage, parseServerControlMessage } from './protocol'
import type { RoomSocket, DriveVerifier } from './room'
import type { DocumentCapabilities } from './capabilities'

const secret = 'room-secret'
const fileId = 'file-1'

class FakeSocket implements RoomSocket {
  sent: Array<string | Uint8Array> = []
  closed?: { code?: number; reason?: string }
  constructor(readonly id: string) {}
  send(data: string | Uint8Array) {
    this.sent.push(data)
  }
  close(code?: number, reason?: string) {
    this.closed = { code, reason }
  }
  lastControl() {
    const last = this.sent[this.sent.length - 1]
    return typeof last === 'string'
      ? parseServerControlMessage(last)
      : undefined
  }
}

function makeVerifier(
  verdicts: Record<string, DocumentCapabilities | undefined>,
): DriveVerifier & { calls: Array<{ fileId: string; userId: string }> } {
  const calls: Array<{ fileId: string; userId: string }> = []
  return {
    calls,
    async verify(checkedFileId, userId) {
      calls.push({ fileId: checkedFileId, userId })
      return verdicts[userId]
    },
  }
}

/** Verifier whose check always fails, as on a Drive outage. */
function makeThrowingVerifier(): DriveVerifier & {
  calls: Array<{ fileId: string; userId: string }>
} {
  const calls: Array<{ fileId: string; userId: string }> = []
  return {
    calls,
    async verify(checkedFileId, userId) {
      calls.push({ fileId: checkedFileId, userId })
      throw new Error('Drive files.get failed with status 500.')
    },
  }
}

const editorCaps: DocumentCapabilities = {
  view: true,
  edit: true,
  comment: false,
}
const viewerCaps: DocumentCapabilities = {
  view: true,
  edit: false,
  comment: false,
}

async function ticketFor(
  userId: string,
  capabilities: DocumentCapabilities,
  exp = 1_000_000,
) {
  return signRealtimeTicket({ userId, fileId, capabilities, exp }, secret)
}

function syncStep1(doc: Doc) {
  const encoder = encoding.createEncoder()
  writeSyncStep1(encoder, doc)
  return encoding.toUint8Array(encoder)
}

/** Lets every already-scheduled microtask run, e.g. a background revalidation. */
async function settle() {
  for (let index = 0; index < 20; index++) await Promise.resolve()
}

/** The room's verdict cache, read-only, so its bounds can be asserted. */
function verdictsOf(room: DocumentRoom) {
  return (room as unknown as { verdicts: Map<string, { at: number }> }).verdicts
}

function updateMessage(update: Uint8Array) {
  const encoder = encoding.createEncoder()
  writeUpdate(encoder, update)
  return encoding.toUint8Array(encoder)
}

async function admittedRoom(
  verifier: DriveVerifier,
  sockets: FakeSocket[],
  users: Array<{
    id: string
    userId: string
    capabilities: DocumentCapabilities
  }>,
  now = () => 500_000,
) {
  const room = new DocumentRoom({ fileId, secret, verifier, now })
  for (const user of users) {
    const socket = new FakeSocket(user.id)
    sockets.push(socket)
    await room.admit(socket, await ticketFor(user.userId, user.capabilities))
  }
  return room
}

describe('DocumentRoom admission', () => {
  it('admits a valid ticket and reports capabilities', async () => {
    const verifier = makeVerifier({ 'user-1': editorCaps })
    const room = new DocumentRoom({
      fileId,
      secret,
      verifier,
      now: () => 500_000,
    })
    const socket = new FakeSocket('s1')
    await expect(
      room.admit(socket, await ticketFor('user-1', editorCaps)),
    ).resolves.toBe(true)
    expect(room.clientCount()).toBe(1)
    expect(socket.lastControl()).toEqual({
      type: 'admitted',
      capabilities: editorCaps,
    })
  })

  it('rejects an invalid ticket and closes the socket', async () => {
    const verifier = makeVerifier({})
    const room = new DocumentRoom({ fileId, secret, verifier })
    const socket = new FakeSocket('s1')
    await expect(room.admit(socket, 'v1.bad.bad')).resolves.toBe(false)
    expect(room.clientCount()).toBe(0)
    expect(socket.closed?.code).toBe(4401)
  })

  it('rejects a ticket for another file', async () => {
    const verifier = makeVerifier({ 'user-1': editorCaps })
    const room = new DocumentRoom({ fileId, secret, verifier })
    const ticket = await signRealtimeTicket(
      {
        userId: 'user-1',
        fileId: 'other-file',
        capabilities: editorCaps,
        exp: 1_000_000,
      },
      secret,
    )
    const socket = new FakeSocket('s1')
    await expect(room.admit(socket, ticket)).resolves.toBe(false)
  })

  it('rejects a view-less ticket', async () => {
    const verifier = makeVerifier({ 'user-1': editorCaps })
    const room = new DocumentRoom({ fileId, secret, verifier })
    const socket = new FakeSocket('s1')
    await expect(
      room.admit(
        socket,
        await ticketFor('user-1', { view: false, edit: false, comment: false }),
      ),
    ).resolves.toBe(false)
  })

  it('runs onRegistered after registering but before sending admitted', async () => {
    const verifier = makeVerifier({ 'user-1': editorCaps })
    const room = new DocumentRoom({
      fileId,
      secret,
      verifier,
      now: () => 500_000,
    })
    const socket = new FakeSocket('s1')
    let sentAtCallback = -1
    const admitted = await room.admit(
      socket,
      await ticketFor('user-1', editorCaps),
      (client) => {
        // The client is already registered, but no acknowledgement has gone
        // out yet — the DO persists the socket attachment in this window.
        sentAtCallback = socket.sent.length
        expect(room.client('s1')).toEqual({
          userId: client.userId,
          capabilities: client.capabilities,
        })
      },
    )
    expect(admitted).toBe(true)
    expect(sentAtCallback).toBe(0)
    expect(socket.lastControl()).toEqual({
      type: 'admitted',
      capabilities: editorCaps,
    })
  })

  it('never calls Drive per connection', async () => {
    const verifier = makeVerifier({ 'user-1': editorCaps })
    const room = new DocumentRoom({
      fileId,
      secret,
      verifier,
      now: () => 500_000,
    })
    const socket = new FakeSocket('s1')
    await room.admit(socket, await ticketFor('user-1', editorCaps))
    expect(verifier.calls).toHaveLength(1) // revalidation on connect, not per message
    room.receive('s1', updateMessage(encodeStateAsUpdate(new Doc())))
    room.receive('s1', syncStep1(new Doc()))
    expect(verifier.calls).toHaveLength(1)
  })

  it('keeps the joining client outside the room until the Drive check settles', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let markStarted!: () => void
    const started = new Promise<void>((resolve) => {
      markStarted = resolve
    })
    const verifier: DriveVerifier & { calls: unknown[] } = {
      calls: [],
      async verify() {
        verifier.calls.push(1)
        // Signal from inside the gated check: the assertions below must run
        // once verification is genuinely in flight, not merely after a few
        // microtasks — otherwise they would also pass against an
        // implementation that registers and acknowledges the client before
        // checking Drive.
        markStarted()
        await gate
        return editorCaps
      },
    }
    const room = new DocumentRoom({
      fileId,
      secret,
      verifier,
      now: () => 500_000,
    })
    const socket = new FakeSocket('s1')

    // Start admission; the Drive check is gated so we can inspect the room
    // while it is pending.
    const admission = room.admit(socket, await ticketFor('user-1', editorCaps))
    // Wait for the Drive check itself to start before asserting room state.
    await started

    // While the check is in flight the client is not yet in the room and no
    // acknowledgement has been sent.
    expect(room.clientCount()).toBe(0)
    expect(room.client('s1')).toBeUndefined()
    expect(socket.sent).toHaveLength(0)

    release()
    await expect(admission).resolves.toBe(true)
    expect(room.clientCount()).toBe(1)
    expect(socket.lastControl()).toEqual({
      type: 'admitted',
      capabilities: editorCaps,
    })
  })

  it('refuses admission when Drive reports no access, without admitting first', async () => {
    const verifier = makeVerifier({ 'user-1': undefined })
    const room = new DocumentRoom({
      fileId,
      secret,
      verifier,
      now: () => 500_000,
    })
    const socket = new FakeSocket('s1')
    // The ticket itself grants view, but Drive now says no access.
    await expect(
      room.admit(socket, await ticketFor('user-1', editorCaps)),
    ).resolves.toBe(false)
    // Rejected outright: never registered, never acknowledged as admitted.
    expect(room.clientCount()).toBe(0)
    expect(socket.closed?.code).toBe(4403)
    const controls = socket.sent.filter(
      (data): data is string => typeof data === 'string',
    )
    expect(controls.some((data) => data.includes('"admitted"'))).toBe(false)
    // A 'revoked' message with all capabilities disabled is sent before the
    // close so a reconnecting client clears stale permissions from its
    // previous session.
    expect(socket.lastControl()).toEqual({
      type: 'revoked',
      capabilities: { view: false, edit: false, comment: false },
    })
  })

  it('admits with Drive-revalidated capabilities rather than ticket capabilities', async () => {
    // The ticket grants edit, but Drive now reports view-only. The client must
    // enter the room at the revalidated level, not the ticket level.
    const verifier = makeVerifier({ 'user-1': viewerCaps })
    const room = new DocumentRoom({
      fileId,
      secret,
      verifier,
      now: () => 500_000,
    })
    const socket = new FakeSocket('s1')
    let persisted: unknown
    await expect(
      room.admit(socket, await ticketFor('user-1', editorCaps), (client) => {
        persisted = client
      }),
    ).resolves.toBe(true)
    expect(socket.lastControl()).toEqual({
      type: 'admitted',
      capabilities: viewerCaps,
    })
    expect(persisted).toMatchObject({ capabilities: viewerCaps })
    expect(room.client('s1')?.capabilities).toEqual(viewerCaps)
    // The downgraded client cannot send updates.
    const source = new Doc()
    source.getMap('root').set('key', 'value')
    room.receive('s1', updateMessage(encodeStateAsUpdate(source)))
    expect(socket.lastControl()?.type).toBe('error')
  })

  it('persists and acknowledges the same effective capabilities', async () => {
    const verifier = makeVerifier({ 'user-1': viewerCaps })
    const room = new DocumentRoom({
      fileId,
      secret,
      verifier,
      now: () => 500_000,
    })
    const socket = new FakeSocket('s1')
    let persistedCaps: DocumentCapabilities | undefined
    await room.admit(
      socket,
      await ticketFor('user-1', editorCaps),
      (client) => {
        persistedCaps = client.capabilities
      },
    )
    const admitted = socket.lastControl()
    expect(admitted?.type).toBe('admitted')
    if (admitted?.type === 'admitted')
      expect(persistedCaps).toEqual(admitted.capabilities)
  })
})

describe('DocumentRoom relay', () => {
  it('relays updates and awareness between admitted clients', async () => {
    const verifier = makeVerifier({ a: editorCaps, b: viewerCaps })
    const sockets: FakeSocket[] = []
    const room = await admittedRoom(verifier, sockets, [
      { id: 'a', userId: 'a', capabilities: editorCaps },
      { id: 'b', userId: 'b', capabilities: viewerCaps },
    ])
    const source = new Doc()
    source.getMap('root').set('key', 'value')
    const update = updateMessage(encodeStateAsUpdate(source))
    room.receive('a', update)
    const [a, b] = sockets
    expect(b.sent.some((data) => typeof data !== 'string')).toBe(true)
    expect(a.sent.filter((data) => typeof data !== 'string')).toHaveLength(0)

    const awareness = new Awareness(new Doc())
    const awarenessUpdate = encodeAwarenessUpdate(awareness, [
      awareness.clientID,
    ])
    const encoder = encoding.createEncoder()
    encoding.writeVarUint(encoder, 3)
    encoding.writeVarUint8Array(encoder, awarenessUpdate)
    room.receive('b', encoding.toUint8Array(encoder))
    expect(a.sent.some((data) => typeof data !== 'string')).toBe(true)
    room.remove('a')
    room.remove('b')
  })

  it('drops updates from view-only clients and answers with an error', async () => {
    const verifier = makeVerifier({ a: editorCaps, b: viewerCaps })
    const sockets: FakeSocket[] = []
    const room = await admittedRoom(verifier, sockets, [
      { id: 'a', userId: 'a', capabilities: editorCaps },
      { id: 'b', userId: 'b', capabilities: viewerCaps },
    ])
    const source = new Doc()
    source.getMap('root').set('key', 'value')
    room.receive('b', updateMessage(encodeStateAsUpdate(source)))
    const [a, b] = sockets
    expect(a.sent.filter((data) => typeof data !== 'string')).toHaveLength(0)
    expect(b.lastControl()?.type).toBe('error')
    room.remove('a')
    room.remove('b')
  })

  it('serves a late joiner buffered updates on sync step 1', async () => {
    const verifier = makeVerifier({
      a: editorCaps,
      b: editorCaps,
      c: editorCaps,
    })
    const sockets: FakeSocket[] = []
    const room = await admittedRoom(verifier, sockets, [
      { id: 'a', userId: 'a', capabilities: editorCaps },
      { id: 'b', userId: 'b', capabilities: editorCaps },
    ])
    const source = new Doc()
    source.getMap('root').set('key', 'value')
    room.receive('a', updateMessage(encodeStateAsUpdate(source)))

    const joiner = new Doc()
    const joinerSocket = new FakeSocket('c')
    sockets.push(joinerSocket)
    await room.admit(joinerSocket, await ticketFor('c', editorCaps))
    room.receive('c', syncStep1(joiner))

    const binary = joinerSocket.sent.find((data) => typeof data !== 'string')
    expect(binary).toBeInstanceOf(Uint8Array)
    const target = new Doc()
    applyUpdate(target, encodeStateAsUpdate(joiner))
    const decoder = decoding.createDecoder(binary as Uint8Array)
    expect(decoding.readVarUint(decoder)).toBe(1) // sync step 2
    const update = decoding.readVarUint8Array(decoder)
    applyUpdate(target, update)
    expect(target.getMap('root').get('key')).toBe('value')
    room.remove('a')
    room.remove('b')
    room.remove('c')
  })
})

describe('DocumentRoom hibernation restore', () => {
  it('exposes the admitted client so the DO can persist an attachment', async () => {
    const verifier = makeVerifier({ 'user-1': editorCaps })
    const room = new DocumentRoom({
      fileId,
      secret,
      verifier,
      now: () => 500_000,
    })
    await room.admit(
      new FakeSocket('s1'),
      await ticketFor('user-1', editorCaps),
    )
    expect(room.client('s1')).toEqual({
      userId: 'user-1',
      capabilities: editorCaps,
    })
    expect(room.client('missing')).toBeUndefined()
  })

  it('relays and enforces capabilities for a socket restored from an attachment', async () => {
    const verifier = makeVerifier({ 'user-1': editorCaps })
    const room = new DocumentRoom({
      fileId,
      secret,
      verifier,
      now: () => 500_000,
    })
    const restored = new FakeSocket('s1')
    room.restore(restored, {
      adapterId: 's1',
      userId: 'user-1',
      capabilities: viewerCaps,
    })
    expect(room.clientCount()).toBe(1)
    // A restored view-only client is still refused server-side.
    const source = new Doc()
    source.getMap('root').set('key', 'value')
    room.receive('s1', updateMessage(encodeStateAsUpdate(source)))
    expect(restored.lastControl()?.type).toBe('error')
  })

  it('ignores a restore whose socket already disconnected', () => {
    const verifier = makeVerifier({})
    const room = new DocumentRoom({ fileId, secret, verifier })
    room.restore(undefined, {
      adapterId: 'gone',
      userId: 'user-1',
      capabilities: editorCaps,
    })
    expect(room.clientCount()).toBe(0)
  })
})

describe('DocumentRoom revocation', () => {
  it('closes the socket when view is lost', async () => {
    let now = 500_000
    const verifier = makeVerifier({ 'user-1': editorCaps })
    const room = new DocumentRoom({ fileId, secret, verifier, now: () => now })
    const socket = new FakeSocket('s1')
    await room.admit(socket, await ticketFor('user-1', editorCaps))
    verifier.verify = vi.fn(async () => undefined)
    now += 31_000 // move past the verdict cache TTL
    await room.revalidate()
    expect(socket.lastControl()).toEqual({
      type: 'revoked',
      capabilities: { view: false, edit: false, comment: false },
    })
    expect(socket.closed?.code).toBe(4403)
    expect(room.clientCount()).toBe(0)
  })

  it('downgrades to awareness-only when edit is lost but view remains', async () => {
    let now = 500_000
    const verifier = makeVerifier({ 'user-1': editorCaps })
    const room = new DocumentRoom({ fileId, secret, verifier, now: () => now })
    const socket = new FakeSocket('s1')
    await room.admit(socket, await ticketFor('user-1', editorCaps))
    verifier.verify = vi.fn(async () => viewerCaps)
    now += 31_000 // move past the verdict cache TTL
    await room.revalidate()
    expect(socket.lastControl()).toEqual({
      type: 'revoked',
      capabilities: viewerCaps,
    })
    expect(socket.closed).toBeUndefined()
    expect(room.clientCount()).toBe(1)
    // Updates are now dropped server-side.
    const source = new Doc()
    source.getMap('root').set('key', 'value')
    room.receive('s1', updateMessage(encodeStateAsUpdate(source)))
    expect(socket.lastControl()?.type).toBe('error')
    room.remove('s1')
  })

  it('caches verdicts per user for verdictCacheTtlMs', async () => {
    let now = 500_000
    const verifier = makeVerifier({ 'user-1': editorCaps })
    const room = new DocumentRoom({ fileId, secret, verifier, now: () => now })
    const socket = new FakeSocket('s1')
    await room.admit(socket, await ticketFor('user-1', editorCaps))
    expect(verifier.calls).toHaveLength(1)
    await room.revalidate()
    expect(verifier.calls).toHaveLength(1) // cached
    now += 31_000
    await room.revalidate()
    expect(verifier.calls).toHaveLength(2) // TTL expired
    room.remove('s1')
  })

  it('revalidates on a publication hint', async () => {
    const now = 500_000
    const verifier = makeVerifier({ 'user-1': editorCaps })
    const room = new DocumentRoom({ fileId, secret, verifier, now: () => now })
    const socket = new FakeSocket('s1')
    await room.admit(socket, await ticketFor('user-1', editorCaps))
    expect(verifier.calls).toHaveLength(1)
    room.receive('s1', encodeControlMessage({ type: 'publication' }))
    await vi.waitFor(() => expect(verifier.calls.length).toBeGreaterThan(1))
    room.remove('s1')
  })

  it('client capabilities hints accelerate revalidation without replacing it', async () => {
    const verifier = makeVerifier({ 'user-1': editorCaps })
    const room = new DocumentRoom({
      fileId,
      secret,
      verifier,
      now: () => 500_000,
    })
    const socket = new FakeSocket('s1')
    await room.admit(socket, await ticketFor('user-1', editorCaps))
    expect(verifier.calls).toHaveLength(1)
    room.receive(
      's1',
      encodeControlMessage({ type: 'capabilities', capabilities: editorCaps }),
    )
    await vi.waitFor(() => expect(verifier.calls.length).toBe(2))
    room.remove('s1')
  })

  it('replays buffered awareness to a late joiner on sync step 1', async () => {
    const verifier = makeVerifier({ a: editorCaps, c: editorCaps })
    const sockets: FakeSocket[] = []
    const room = await admittedRoom(verifier, sockets, [
      { id: 'a', userId: 'a', capabilities: editorCaps },
    ])
    const awareness = new Awareness(new Doc())
    awareness.setLocalState({ presence: true })
    const encoder = encoding.createEncoder()
    encoding.writeVarUint(encoder, 3)
    encoding.writeVarUint8Array(
      encoder,
      encodeAwarenessUpdate(awareness, [awareness.clientID]),
    )
    room.receive('a', encoding.toUint8Array(encoder))

    const joinerSocket = new FakeSocket('c')
    sockets.push(joinerSocket)
    await room.admit(joinerSocket, await ticketFor('c', editorCaps))
    room.receive('c', syncStep1(new Doc()))
    const replayed = joinerSocket.sent.filter(
      (data) => typeof data !== 'string' && data[0] === 3,
    )
    expect(replayed).toHaveLength(1)
    room.remove('a')
    room.remove('c')
  })

  it('ignores messages from unknown sockets', async () => {
    const verifier = makeVerifier({})
    const room = new DocumentRoom({ fileId, secret, verifier })
    room.receive('ghost', updateMessage(encodeStateAsUpdate(new Doc())))
    room.receive('ghost', encodeControlMessage({ type: 'publication' }))
    expect(verifier.calls).toHaveLength(0)
  })
})

describe('DocumentRoom revalidation resilience', () => {
  it('keeps an editor when the revalidation check throws', async () => {
    let now = 500_000
    const verifier = makeVerifier({ a: editorCaps, b: editorCaps })
    const sockets: FakeSocket[] = []
    const room = await admittedRoom(
      verifier,
      sockets,
      [
        { id: 'a', userId: 'a', capabilities: editorCaps },
        { id: 'b', userId: 'b', capabilities: editorCaps },
      ],
      () => now,
    )
    verifier.verify = vi.fn(async () => {
      throw new Error('Drive files.get failed with status 500.')
    })
    now += 31_000 // move past the verdict cache TTL
    await expect(room.revalidate()).resolves.toBeUndefined()
    const [a, b] = sockets
    expect(a.closed).toBeUndefined()
    expect(b.closed).toBeUndefined()
    expect(
      a.sent.filter(
        (data) => typeof data === 'string' && data.includes('"revoked"'),
      ),
    ).toHaveLength(0)
    expect(room.clientCount()).toBe(2)
    expect(room.client('a')?.capabilities).toEqual(editorCaps)

    // Still in the room: a subsequent relay reaches the other editor.
    const source = new Doc()
    source.getMap('root').set('key', 'value')
    const before = b.sent.filter((data) => typeof data !== 'string').length
    room.receive('a', updateMessage(encodeStateAsUpdate(source)))
    expect(b.sent.filter((data) => typeof data !== 'string')).toHaveLength(
      before + 1,
    )
    room.remove('a')
    room.remove('b')
  })

  it('downgrades an editor when revalidation reports lost edit', async () => {
    let now = 500_000
    const verifier = makeVerifier({ 'user-1': editorCaps })
    const room = new DocumentRoom({ fileId, secret, verifier, now: () => now })
    const socket = new FakeSocket('s1')
    await room.admit(socket, await ticketFor('user-1', editorCaps))
    verifier.verify = vi.fn(async () => viewerCaps)
    now += 31_000 // move past the verdict cache TTL
    await room.revalidate()
    expect(socket.lastControl()).toEqual({
      type: 'revoked',
      capabilities: viewerCaps,
    })
    expect(socket.closed).toBeUndefined()
    expect(room.clientCount()).toBe(1)
    expect(room.client('s1')?.capabilities).toEqual(viewerCaps)
    room.remove('s1')
  })

  it('does not revoke a user whose first revalidation throws', async () => {
    const verifier = makeThrowingVerifier()
    const room = new DocumentRoom({
      fileId,
      secret,
      verifier,
      now: () => 500_000,
    })
    const socket = new FakeSocket('s1')
    await expect(
      room.admit(socket, await ticketFor('user-1', editorCaps)),
    ).resolves.toBe(true)
    expect(verifier.calls).toHaveLength(1)
    expect(socket.closed).toBeUndefined()
    expect(socket.lastControl()).toEqual({
      type: 'admitted',
      capabilities: editorCaps,
    })
    expect(room.clientCount()).toBe(1)
    expect(room.client('s1')?.capabilities).toEqual(editorCaps)
    room.remove('s1')
  })

  it('revokes a user when background revalidation in revalidate() fails and no verdict exists', async () => {
    const verifier = makeThrowingVerifier()
    const room = new DocumentRoom({
      fileId,
      secret,
      verifier,
      now: () => 500_000,
    })
    const socket = new FakeSocket('s1')
    await expect(
      room.admit(socket, await ticketFor('user-1', editorCaps)),
    ).resolves.toBe(true)
    expect(socket.closed).toBeUndefined()

    await room.revalidate()

    expect(socket.lastControl()).toEqual({
      type: 'revoked',
      capabilities: { view: false, edit: false, comment: false },
    })
    expect(socket.closed?.code).toBe(4403)
    expect(room.clientCount()).toBe(0)
    expect(room.hasClient('s1')).toBe(false)
  })

  it('revokes a restored client without cached verdict when revalidation throws', async () => {
    const verifier = makeThrowingVerifier()
    const room = new DocumentRoom({
      fileId,
      secret,
      verifier,
      now: () => 500_000,
    })
    const socket = new FakeSocket('s1')
    room.restore(socket, {
      adapterId: 's1',
      userId: 'user-1',
      capabilities: editorCaps,
    })
    expect(room.clientCount()).toBe(1)

    await room.revalidate()

    expect(socket.lastControl()).toEqual({
      type: 'revoked',
      capabilities: { view: false, edit: false, comment: false },
    })
    expect(socket.closed?.code).toBe(4403)
    expect(room.clientCount()).toBe(0)
  })

  it('still revokes and closes with 4403 on a genuine undefined verdict', async () => {
    let now = 500_000
    const verifier = makeVerifier({ 'user-1': editorCaps })
    const room = new DocumentRoom({ fileId, secret, verifier, now: () => now })
    const socket = new FakeSocket('s1')
    await room.admit(socket, await ticketFor('user-1', editorCaps))
    verifier.verify = vi.fn(async () => undefined)
    now += 31_000 // move past the verdict cache TTL
    await room.revalidate()
    expect(socket.lastControl()).toEqual({
      type: 'revoked',
      capabilities: { view: false, edit: false, comment: false },
    })
    expect(socket.closed?.code).toBe(4403)
    expect(room.clientCount()).toBe(0)
  })

  it('reports the downgraded capabilities through onCapabilitiesChanged', async () => {
    let now = 500_000
    const verifier = makeVerifier({ 'user-1': editorCaps })
    const onCapabilitiesChanged = vi.fn()
    const room = new DocumentRoom({
      fileId,
      secret,
      verifier,
      now: () => now,
      onCapabilitiesChanged,
    })
    const socket = new FakeSocket('s1')
    await room.admit(socket, await ticketFor('user-1', editorCaps))
    verifier.verify = vi.fn(async () => viewerCaps)
    now += 31_000 // move past the verdict cache TTL
    await room.revalidate()
    // Fires on admission too, so assert the latest report is the downgrade.
    // Fires only when capabilities actually moved, so admission (which repeats
    // the ticket's own capabilities) reports nothing.
    expect(onCapabilitiesChanged.mock.calls).toEqual([['s1', viewerCaps]])
    room.remove('s1')
  })

  it('keeps the room when a publication revalidation hits a Drive outage', async () => {
    const verifier = makeVerifier({ 'user-1': editorCaps })
    const room = new DocumentRoom({
      fileId,
      secret,
      verifier,
      now: () => 500_000,
    })
    const socket = new FakeSocket('s1')
    await room.admit(socket, await ticketFor('user-1', editorCaps))

    const verify = vi.fn(async () => {
      throw new Error('Drive files.get failed with status 500.')
    })
    verifier.verify = verify
    // A save marks the verdict stale; the pass that follows cannot reach
    // Drive, so the last known verdict has to stand in for it.
    room.receive('s1', encodeControlMessage({ type: 'publication' }))
    await vi.waitFor(() => expect(verify).toHaveBeenCalled())

    await room.revalidate()

    expect(socket.closed).toBeUndefined()
    expect(room.clientCount()).toBe(1)
    expect(room.client('s1')?.capabilities).toEqual(editorCaps)
    expect(socket.lastControl()).toEqual({
      type: 'admitted',
      capabilities: editorCaps,
    })
    room.remove('s1')
  })

  it('marks verdicts stale on a publication hint instead of dropping them', async () => {
    const verifier = makeVerifier({ 'user-1': editorCaps })
    const room = new DocumentRoom({
      fileId,
      secret,
      verifier,
      now: () => 500_000,
    })
    const socket = new FakeSocket('s1')
    await room.admit(socket, await ticketFor('user-1', editorCaps))
    expect(verdictsOf(room).get('user-1')?.at).toBe(500_000)

    // A save means every cached verdict must be re-checked, but the entry
    // itself stays behind as the fallback for a check that cannot complete.
    room.receive('s1', encodeControlMessage({ type: 'publication' }))
    expect(verdictsOf(room).get('user-1')?.at).toBe(0)
    await settle()
    room.remove('s1')
  })
})

describe('DocumentRoom revalidation traffic', () => {
  it('drops cached verdicts for users no longer in the room', async () => {
    const verifier = makeVerifier({ a: editorCaps, b: editorCaps })
    const sockets: FakeSocket[] = []
    const room = await admittedRoom(verifier, sockets, [
      { id: 'a', userId: 'a', capabilities: editorCaps },
      { id: 'b', userId: 'b', capabilities: editorCaps },
    ])
    expect([...verdictsOf(room).keys()].sort()).toEqual(['a', 'b'])

    room.remove('b')
    await room.revalidate()

    // The cache must not grow for the life of the object.
    expect([...verdictsOf(room).keys()]).toEqual(['a'])
    room.remove('a')
  })

  it('ignores a publication hint from a view-only client', async () => {
    let now = 500_000
    const verifier = makeVerifier({ 'user-1': viewerCaps })
    const room = new DocumentRoom({ fileId, secret, verifier, now: () => now })
    const socket = new FakeSocket('s1')
    await room.admit(socket, await ticketFor('user-1', viewerCaps))

    const verify = vi.fn(async () => viewerCaps)
    verifier.verify = verify
    now += 31_000 // a pass started by the hint would have to re-check Drive
    room.receive('s1', encodeControlMessage({ type: 'publication' }))
    await settle()

    // A viewer cannot publish, so its hint must not fan out into Drive calls.
    expect(verify).not.toHaveBeenCalled()
    room.remove('s1')
  })

  it('coalesces a burst of capability hints into one Drive check', async () => {
    const verifier = makeVerifier({ 'user-1': editorCaps })
    const room = new DocumentRoom({
      fileId,
      secret,
      verifier,
      now: () => 500_000,
    })
    const socket = new FakeSocket('s1')
    await room.admit(socket, await ticketFor('user-1', editorCaps))
    expect(verifier.calls).toHaveLength(1)

    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const verify = vi.fn(async () => {
      await gate
      return editorCaps
    })
    verifier.verify = verify
    for (let index = 0; index < 5; index++)
      room.receive(
        's1',
        encodeControlMessage({
          type: 'capabilities',
          capabilities: editorCaps,
        }),
      )

    // The first hint owns the Drive call; the rest join it.
    expect(verify).toHaveBeenCalledTimes(1)
    release()
    await settle()
    expect(verify).toHaveBeenCalledTimes(1)

    // The guard is released, so a later hint checks Drive again.
    room.receive(
      's1',
      encodeControlMessage({ type: 'capabilities', capabilities: editorCaps }),
    )
    await settle()
    expect(verify).toHaveBeenCalledTimes(2)
    room.remove('s1')
  })
})

describe('DocumentRoom frame handling', () => {
  it('drops truncated binary frames instead of throwing', async () => {
    const verifier = makeVerifier({ 'user-1': editorCaps })
    const room = new DocumentRoom({
      fileId,
      secret,
      verifier,
      now: () => 500_000,
    })
    const socket = new FakeSocket('s1')
    await room.admit(socket, await ticketFor('user-1', editorCaps))
    const sentBefore = socket.sent.length

    // A message type with no body, and a length prefix that runs past the end.
    expect(() => room.receive('s1', new Uint8Array([0]))).not.toThrow()
    expect(() => room.receive('s1', new Uint8Array([2]))).not.toThrow()
    expect(() => room.receive('s1', new Uint8Array([2, 255]))).not.toThrow()
    expect(() =>
      room.receive('s1', new Uint8Array([1, 255, 255, 255, 255, 7])),
    ).not.toThrow()

    expect(socket.sent).toHaveLength(sentBefore)
    expect(room.clientCount()).toBe(1)
    room.remove('s1')
  })
})
