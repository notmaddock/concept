import { assetId, isAssetId, normalizeAssetMediaType } from '../assets'
import type { AssetId } from '../assets'
import type { PackageLimits } from '../limits'
import { IncompleteAssetsError, fail } from './errors'
import { pathFor } from './manifest'
import type { Manifest } from './manifest'
import type { PackageAsset } from './types'
import { isValidLength } from './validation'
import { expandEntry } from './zip-reader'
import type { ZipEntry } from './zip-reader'

export const compareIds = (a: AssetId, b: AssetId) =>
  a < b ? -1 : a > b ? 1 : 0

export function sortedPackageAssets(assets: PackageAsset[]): PackageAsset[] {
  return assets
    .map(({ descriptor, blob }) => ({ descriptor: { ...descriptor }, blob }))
    .sort((a, b) => compareIds(a.descriptor.id, b.descriptor.id))
}

export async function readAssetInventory(
  bytes: Uint8Array,
  entries: ZipEntry[],
  manifest: Manifest,
  signal?: AbortSignal,
): Promise<{
  assets: PackageAsset[]
  available: Set<AssetId>
  missing: Set<AssetId>
}> {
  const inventory = new Map(entries.map((entry) => [entry.path, entry]))
  const declared = new Set([
    'manifest.json',
    'document.yjs',
    ...manifest.assets.map((asset) => asset.path),
  ])
  for (const entry of entries)
    if (!declared.has(entry.path)) fail('Undeclared asset payload')

  const assets: PackageAsset[] = []
  const available = new Set<AssetId>()
  const missing = new Set<AssetId>()

  for (const descriptor of manifest.assets) {
    signal?.throwIfAborted()
    const entry = inventory.get(descriptor.path)
    if (!entry) {
      missing.add(descriptor.id)
      continue
    }
    const payload = expandEntry(bytes, entry, signal)
    if (
      payload.length !== descriptor.byteLength ||
      (await assetId(payload)) !== descriptor.id
    )
      return fail('Asset hash or size mismatch')
    const mediaType = normalizeAssetMediaType(payload)
    available.add(descriptor.id)
    assets.push({
      descriptor: {
        id: descriptor.id,
        byteLength: payload.length,
        mediaType,
      },
      blob: new Blob([payload as Uint8Array<ArrayBuffer>], {
        type: mediaType,
      }),
    })
  }

  return { assets, available, missing }
}

export async function prepareAssetPayloads(
  assets: PackageAsset[],
  limits: PackageLimits,
  signal?: AbortSignal,
): Promise<{ payloads: Record<string, Uint8Array>; ids: Set<AssetId> }> {
  const ids = new Set<AssetId>()
  const payloads: Record<string, Uint8Array> = Object.create(null) as Record<
    string,
    Uint8Array
  >

  for (const { descriptor, blob } of assets) {
    signal?.throwIfAborted()
    if (
      !isAssetId(descriptor.id) ||
      !isValidLength(descriptor.byteLength, limits.assetBytes) ||
      descriptor.byteLength !== blob.size ||
      ids.has(descriptor.id)
    )
      fail('Invalid or duplicate package asset')
    const bytes = new Uint8Array(await blob.arrayBuffer())
    if (
      (await assetId(bytes)) !== descriptor.id ||
      normalizeAssetMediaType(bytes) !== descriptor.mediaType
    )
      fail('Asset descriptor does not match its bytes')
    ids.add(descriptor.id)
    payloads[pathFor(descriptor.id)] = bytes
  }

  return { payloads, ids }
}

export function assertCompleteAssets(
  required: AssetId[],
  available: Set<AssetId>,
) {
  const missing = required.filter((id) => !available.has(id))
  if (missing.length) throw new IncompleteAssetsError(missing)
}
