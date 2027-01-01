import { assetId } from '../assets'
import type { AssetId } from '../assets'
import { packageLimits } from '../limits'
import type { PackageLimits } from '../limits'
import { collectReferencesFromDoc, UnsupportedNodeError } from '../references'
import { PackageSizeError, PackageValidationError, fail } from './errors'
import { readAssetInventory } from './inventory'
import { parseManifest } from './manifest'
import type {
  NormalizedSnapshot,
  PackageAsset,
  PackageOptions,
  PackageReadResult,
} from './types'
import { isRecord, normalizeName, validateUpdate } from './validation'
import { expandEntry, zipEntries } from './zip-reader'
import type { ZipEntry } from './zip-reader'

const decoder = new TextDecoder('utf-8', { fatal: true })

async function readLegacyPackage(
  bytes: Uint8Array,
  limits: PackageLimits,
): Promise<PackageReadResult> {
  let value: unknown
  try {
    value = JSON.parse(decoder.decode(bytes))
  } catch {
    return fail('Invalid Concept file')
  }
  if (
    !isRecord(value) ||
    value.format !== 'concept' ||
    value.origin !== 'Concept' ||
    !Number.isSafeInteger(value.version)
  )
    return fail('Invalid Concept file')
  if (value.version !== 1)
    return {
      kind: 'unsupported',
      reason: 'version',
      version: value.version as number,
      features: [],
    }
  const name = normalizeName(value.name, limits)
  if (
    typeof value.update !== 'string' ||
    value.update.length > Math.ceil(limits.documentBytes / 3) * 4 ||
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(
      value.update,
    )
  )
    return fail('Invalid legacy document update')
  const update = Uint8Array.from(atob(value.update), (character) =>
    character.charCodeAt(0),
  )
  const doc = validateUpdate(update, limits)
  const snapshot: NormalizedSnapshot = {
    name,
    update,
    assets: [],
    requiredFeatures: [],
  }
  try {
    const missingAssets = collectReferencesFromDoc(doc).sort()
    return missingAssets.length
      ? { kind: 'incomplete', snapshot, missingAssets }
      : { kind: 'complete', snapshot }
  } catch (error) {
    if (error instanceof UnsupportedNodeError)
      return {
        kind: 'unsupported',
        reason: 'features',
        version: 1,
        features: [`node:${error.nodeType}`],
      }
    throw error
  } finally {
    doc.destroy()
  }
}

async function readZipPackage(
  bytes: Uint8Array,
  limits: PackageLimits,
  signal?: AbortSignal,
): Promise<PackageReadResult> {
  let entries: ZipEntry[]
  try {
    entries = zipEntries(bytes, limits)
  } catch (error) {
    if (error instanceof PackageValidationError) throw error
    return fail('Invalid ZIP structure')
  }
  const inventory = new Map(entries.map((entry) => [entry.path, entry]))
  const manifestEntry = inventory.get('manifest.json')
  if (!manifestEntry) return fail('Missing manifest')
  let value: unknown
  try {
    value = JSON.parse(
      decoder.decode(expandEntry(bytes, manifestEntry, signal)),
    )
  } catch (error) {
    if (error instanceof PackageValidationError) throw error
    return fail('Invalid manifest JSON')
  }
  const manifest = parseManifest(value, limits)
  if ('kind' in manifest) return manifest
  const documentEntry = inventory.get('document.yjs')
  if (!documentEntry) return fail('Missing document update')
  const update = expandEntry(bytes, documentEntry, signal)
  if (
    update.length !== manifest.document.byteLength ||
    (await assetId(update)) !== manifest.document.sha256
  )
    return fail('Document hash or size mismatch')
  const doc = validateUpdate(update, limits)
  let assets: PackageAsset[] = []
  const missing = new Set<AssetId>()
  try {
    const result = await readAssetInventory(bytes, inventory, manifest, signal)
    assets = result.assets
    for (const id of result.missing) missing.add(id)
    for (const id of collectReferencesFromDoc(doc))
      if (!result.available.has(id)) missing.add(id)
  } catch (error) {
    if (error instanceof UnsupportedNodeError)
      return {
        kind: 'unsupported',
        reason: 'features',
        version: 2,
        features: [`node:${error.nodeType}`],
      }
    throw error
  } finally {
    doc.destroy()
  }
  signal?.throwIfAborted()
  const snapshot = {
    name: manifest.name,
    update,
    assets,
    requiredFeatures: manifest.requiredFeatures,
  }
  return missing.size
    ? { kind: 'incomplete', snapshot, missingAssets: [...missing].sort() }
    : { kind: 'complete', snapshot }
}

export async function readPackage(
  input: Blob | Uint8Array,
  options: PackageOptions = {},
): Promise<PackageReadResult> {
  const limits = { ...packageLimits, ...options.limits }
  options.signal?.throwIfAborted()
  const binaryInput = ArrayBuffer.isView(input)
  const size = binaryInput ? input.byteLength : input.size
  if (size > limits.packageBytes) throw new PackageSizeError()
  const bytes = binaryInput
    ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
    : new Uint8Array(await input.arrayBuffer())
  options.signal?.throwIfAborted()
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b)
    return readLegacyPackage(bytes, limits)
  return readZipPackage(bytes, limits, options.signal)
}
