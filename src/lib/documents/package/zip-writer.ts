import { zipSync } from 'fflate'
import type { PackageLimits } from '../limits'
import { PackageSizeError } from './errors'

const encoder = new TextEncoder()

export function storedZipSize(
  payloadBytes: number,
  paths: readonly string[],
): number {
  return (
    payloadBytes +
    22 +
    paths.reduce(
      (total, path) => total + 76 + 2 * encoder.encode(path).length,
      0,
    )
  )
}

export function writeStoredZip(
  entries: Record<string, Uint8Array>,
  limits: PackageLimits,
): Uint8Array {
  // Stored entries keep already-compressed assets intact and bound writer CPU.
  const output = zipSync(entries, { level: 0 })
  if (output.length > limits.packageBytes) throw new PackageSizeError()
  return output
}
