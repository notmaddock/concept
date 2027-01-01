import { assetId } from '../assets'
import { packageLimits } from '../limits'
import { collectReferencesFromDoc } from '../references'
import { fail } from './errors'
import {
  assertCompleteAssets,
  prepareAssetPayloads,
  sortedPackageAssets,
} from './inventory'
import { packageManifest } from './manifest'
import type { NormalizedSnapshot, PackageOptions } from './types'
import {
  normalizeName,
  unsupportedFeatures,
  validateFeatures,
  validateUpdate,
} from './validation'
import { writeStoredZip } from './zip-writer'

export async function writePackage(
  snapshot: NormalizedSnapshot,
  options: PackageOptions = {},
): Promise<Uint8Array> {
  const limits = { ...packageLimits, ...options.limits }
  options.signal?.throwIfAborted()
  const name = normalizeName(snapshot.name, limits)
  const update = snapshot.update.slice()
  const doc = validateUpdate(update, limits)
  try {
    const requiredFeatures = validateFeatures(snapshot.requiredFeatures, limits)
    if (unsupportedFeatures(requiredFeatures).length)
      fail('Unsupported required package feature')
    const required = collectReferencesFromDoc(doc)
    const assets = sortedPackageAssets(snapshot.assets)
    const manifestBytes = packageManifest(
      name,
      update.length,
      assets.map(({ descriptor }) => descriptor),
      requiredFeatures,
      await assetId(update),
      limits,
    )
    const { payloads: assetPayloads, ids } = await prepareAssetPayloads(
      assets,
      limits,
      options.signal,
    )
    assertCompleteAssets(required, ids)
    options.signal?.throwIfAborted()
    return writeStoredZip(
      {
        'manifest.json': manifestBytes,
        'document.yjs': update,
        ...assetPayloads,
      },
      limits,
    )
  } finally {
    doc.destroy()
  }
}
