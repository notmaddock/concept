import type { AssetDescriptor, AssetId } from '../assets'
import type { PackageLimits } from '../limits'

export interface PackageAsset {
  descriptor: AssetDescriptor
  blob: Blob
}

export interface NormalizedSnapshot {
  name: string
  update: Uint8Array
  assets: PackageAsset[]
  requiredFeatures: string[]
}

export type PackageReadResult =
  | { kind: 'complete'; snapshot: NormalizedSnapshot }
  | {
      kind: 'incomplete'
      snapshot: NormalizedSnapshot
      missingAssets: AssetId[]
    }
  | {
      kind: 'unsupported'
      reason: 'version' | 'features'
      version: number
      features: string[]
    }

export type UnsupportedPackage = Extract<
  PackageReadResult,
  { kind: 'unsupported' }
>

export interface PackageOptions {
  limits?: Partial<PackageLimits>
  signal?: AbortSignal
}

export type RevisionSnapshot = Pick<
  NormalizedSnapshot,
  'name' | 'update' | 'requiredFeatures'
> & {
  assets: ReadonlyArray<{ descriptor: AssetDescriptor }>
}
