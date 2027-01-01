import { isAssetId } from '../assets'
import type { AssetDescriptor, AssetId } from '../assets'
import { packageLimits } from '../limits'
import type { PackageLimits } from '../limits'
import { PackageSizeError, fail } from './errors'
import type { UnsupportedPackage } from './types'
import {
  isRecord,
  isValidLength,
  normalizeName,
  unsupportedFeatures,
  validateFeatures,
} from './validation'
import { storedZipSize } from './zip-writer'

const encoder = new TextEncoder()

export interface Manifest {
  format: 'concept'
  version: 2
  origin: 'Concept'
  name: string
  document: {
    path: 'document.yjs'
    encoding: 'yjs-update-v1'
    sha256: AssetId
    byteLength: number
  }
  assets: Array<AssetDescriptor & { path: string }>
  requiredFeatures: string[]
}

export const pathFor = (id: AssetId) => `assets/${id.slice(7)}`

export function parseManifest(
  value: unknown,
  limits: PackageLimits,
): Manifest | UnsupportedPackage {
  if (
    !isRecord(value) ||
    value.format !== 'concept' ||
    value.origin !== 'Concept' ||
    !Number.isSafeInteger(value.version)
  )
    return fail('Invalid Concept manifest')
  if (value.version !== 2)
    return {
      kind: 'unsupported',
      reason: 'version',
      version: value.version as number,
      features: [],
    }
  const requiredFeatures = validateFeatures(value.requiredFeatures, limits)
  const unsupported = unsupportedFeatures(requiredFeatures)
  if (unsupported.length)
    return {
      kind: 'unsupported',
      reason: 'features',
      version: 2,
      features: unsupported,
    }
  const name = normalizeName(value.name, limits)
  const document = value.document
  if (
    !isRecord(document) ||
    document.path !== 'document.yjs' ||
    document.encoding !== 'yjs-update-v1' ||
    !isAssetId(document.sha256) ||
    !isValidLength(document.byteLength, limits.documentBytes)
  )
    return fail('Invalid document descriptor')
  if (!Array.isArray(value.assets) || value.assets.length + 2 > limits.entries)
    return fail('Invalid asset inventory')
  const assets: Manifest['assets'] = []
  const ids = new Set<string>()
  for (const asset of value.assets) {
    if (
      !isRecord(asset) ||
      !isAssetId(asset.id) ||
      asset.path !== pathFor(asset.id) ||
      !isValidLength(asset.byteLength, limits.assetBytes) ||
      typeof asset.mediaType !== 'string' ||
      !/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/.test(asset.mediaType) ||
      asset.mediaType.length > 127 ||
      ids.has(asset.id)
    )
      return fail('Invalid or duplicate asset descriptor')
    ids.add(asset.id)
    assets.push({
      id: asset.id,
      path: asset.path,
      mediaType: asset.mediaType,
      byteLength: asset.byteLength,
    })
  }
  return {
    format: 'concept',
    version: 2,
    origin: 'Concept',
    name,
    document: {
      path: 'document.yjs',
      encoding: 'yjs-update-v1',
      sha256: document.sha256,
      byteLength: document.byteLength,
    },
    assets,
    requiredFeatures,
  }
}

// The document digest always occupies the same number of UTF-8 bytes.
const projectedDigest = `sha256:${'0'.repeat(64)}` as AssetId

export function assertPackageFits(
  name: string,
  updateBytes: number,
  assets: ReadonlyArray<AssetDescriptor>,
) {
  packageManifest(name, updateBytes, assets, [], projectedDigest, packageLimits)
}

export function packageManifest(
  name: string,
  updateBytes: number,
  assets: ReadonlyArray<AssetDescriptor>,
  requiredFeatures: string[],
  sha256: AssetId,
  limits: PackageLimits,
): Uint8Array {
  if (assets.length + 2 > limits.entries || updateBytes > limits.documentBytes)
    throw new PackageSizeError()
  const manifest: Manifest = {
    format: 'concept',
    version: 2,
    origin: 'Concept',
    name,
    document: {
      path: 'document.yjs',
      encoding: 'yjs-update-v1',
      sha256,
      byteLength: updateBytes,
    },
    assets: assets.map((descriptor) => ({
      ...descriptor,
      path: pathFor(descriptor.id),
    })),
    requiredFeatures,
  }
  const manifestBytes = encoder.encode(JSON.stringify(manifest))
  const expanded =
    updateBytes + assets.reduce((total, asset) => total + asset.byteLength, 0)
  if (
    manifestBytes.length > limits.manifestBytes ||
    expanded + manifestBytes.length > limits.expandedBytes
  )
    throw new PackageSizeError()
  const storedBytes = storedZipSize(expanded + manifestBytes.length, [
    'manifest.json',
    manifest.document.path,
    ...manifest.assets.map((asset) => asset.path),
  ])
  if (storedBytes > limits.packageBytes) throw new PackageSizeError()
  return manifestBytes
}
