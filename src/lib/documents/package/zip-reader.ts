import { Inflate } from 'fflate'
import type { PackageLimits } from '../limits'
import { PackageValidationError, fail } from './errors'

const decoder = new TextDecoder('utf-8', { fatal: true })

export interface ZipEntry {
  path: string
  method: number
  crc: number
  compressed: number
  expanded: number
  start: number
}

const crcTable = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index
  for (let bit = 0; bit < 8; bit++)
    value = (value >>> 1) ^ (0xedb88320 & -(value & 1))
  return value >>> 0
})

function crc32(bytes: Uint8Array) {
  let crc = -1
  for (const byte of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255]
  return (crc ^ -1) >>> 0
}

export function zipEntries(
  bytes: Uint8Array,
  limits: PackageLimits,
): ZipEntry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const u16 = (offset: number) => view.getUint16(offset, true)
  const u32 = (offset: number) => view.getUint32(offset, true)
  let end = bytes.length - 22
  const minimum = Math.max(0, end - 65535)
  while (
    end >= minimum &&
    (u32(end) !== 0x06054b50 || end + 22 + u16(end + 20) !== bytes.length)
  )
    end--
  if (end < minimum) return fail('Truncated or invalid ZIP directory')
  if (u16(end + 4) || u16(end + 6) || u16(end + 8) !== u16(end + 10))
    fail('Multi-disk ZIP packages are unsupported')
  const count = u16(end + 10)
  const centralSize = u32(end + 12)
  const centralStart = u32(end + 16)
  if (count > limits.entries || centralStart + centralSize !== end)
    fail('Invalid ZIP directory bounds')
  const result: ZipEntry[] = []
  const paths = new Set<string>()
  let cursor = centralStart
  let expandedTotal = 0
  let localEnd = 0
  for (let index = 0; index < count; index++) {
    if (cursor + 46 > end || u32(cursor) !== 0x02014b50)
      fail('Malformed ZIP directory entry')
    const flags = u16(cursor + 8)
    const method = u16(cursor + 10)
    const crc = u32(cursor + 16)
    const compressed = u32(cursor + 20)
    const expanded = u32(cursor + 24)
    const nameSize = u16(cursor + 28)
    const extraSize = u16(cursor + 30)
    const commentSize = u16(cursor + 32)
    const local = u32(cursor + 42)
    const next = cursor + 46 + nameSize + extraSize + commentSize
    if (
      next > end ||
      flags & ~0x080e ||
      (method !== 0 && method !== 8) ||
      u16(cursor + 34)
    )
      fail('Unsupported or encrypted ZIP entry')
    const path = decoder.decode(
      bytes.subarray(cursor + 46, cursor + 46 + nameSize),
    )
    if (
      !(
        path === 'manifest.json' ||
        path === 'document.yjs' ||
        /^assets\/[0-9a-f]{64}$/.test(path)
      ) ||
      paths.has(path)
    )
      fail('Unexpected or duplicate ZIP path')
    paths.add(path)
    const maximum =
      path === 'manifest.json'
        ? limits.manifestBytes
        : path === 'document.yjs'
          ? limits.documentBytes
          : limits.assetBytes
    expandedTotal += expanded
    if (
      expanded > maximum ||
      expandedTotal > limits.expandedBytes ||
      expanded > Math.max(1, compressed) * limits.expansionRatio
    )
      fail('ZIP expansion exceeds resource limits')
    if (
      local !== localEnd ||
      local + 30 > centralStart ||
      u32(local) !== 0x04034b50 ||
      u16(local + 6) !== flags ||
      u16(local + 8) !== method
    )
      fail('Invalid local ZIP header')
    const localNameSize = u16(local + 26)
    const start = local + 30 + localNameSize + u16(local + 28)
    if (
      start + compressed > centralStart ||
      decoder.decode(bytes.subarray(local + 30, local + 30 + localNameSize)) !==
        path
    )
      fail('Conflicting ZIP entry names or bounds')
    if (
      !(flags & 8) &&
      (u32(local + 14) !== crc ||
        u32(local + 18) !== compressed ||
        u32(local + 22) !== expanded)
    )
      fail('Conflicting ZIP entry sizes')
    localEnd = start + compressed
    if (flags & 8) {
      if (localEnd + 12 > centralStart) fail('Missing ZIP data descriptor')
      if (u32(localEnd) === 0x08074b50) localEnd += 4
      if (
        localEnd + 12 > centralStart ||
        u32(localEnd) !== crc ||
        u32(localEnd + 4) !== compressed ||
        u32(localEnd + 8) !== expanded
      )
        fail('Invalid ZIP data descriptor')
      localEnd += 12
    }
    result.push({ path, method, crc, compressed, expanded, start })
    cursor = next
  }
  if (cursor !== end || localEnd !== centralStart) fail('Undeclared ZIP data')
  return result
}

export function expandEntry(
  bytes: Uint8Array,
  entry: ZipEntry,
  signal?: AbortSignal,
): Uint8Array {
  const compressed = bytes.subarray(entry.start, entry.start + entry.compressed)
  let output: Uint8Array
  if (entry.method === 0) output = compressed.slice()
  else {
    const chunks: Uint8Array[] = []
    let size = 0
    const inflate = new Inflate((chunk) => {
      size += chunk.length
      if (size > entry.expanded)
        fail('ZIP entry exceeds its declared expanded size')
      chunks.push(chunk)
    })
    // Small compressed chunks bound allocations even when a hostile deflate
    // stream lies about its expanded length in the central directory.
    try {
      if (!compressed.length) inflate.push(compressed, true)
      for (let offset = 0; offset < compressed.length; offset += 256) {
        signal?.throwIfAborted()
        inflate.push(
          compressed.subarray(offset, offset + 256),
          offset + 256 >= compressed.length,
        )
      }
    } catch (error) {
      if (signal?.aborted || error instanceof PackageValidationError)
        throw error
      fail('Invalid ZIP compression stream')
    }
    output = new Uint8Array(size)
    let offset = 0
    for (const chunk of chunks) {
      output.set(chunk, offset)
      offset += chunk.length
    }
  }
  if (output.length !== entry.expanded || crc32(output) !== entry.crc)
    fail('ZIP entry size or CRC mismatch')
  return output
}
