import type { AssetId } from '../assets'

export class PackageValidationError extends Error {
  readonly code = 'invalid-package'
}

export class PackageSizeError extends PackageValidationError {
  constructor(
    message = 'The document exceeds the package size limit. Try smaller images or split the content into separate documents.',
  ) {
    super(message)
    this.name = 'PackageSizeError'
  }
}

export class IncompleteAssetsError extends Error {
  readonly code = 'incomplete-assets'
  constructor(readonly missingAssets: readonly AssetId[]) {
    super(
      'Some document assets are unavailable. Recover them before saving or exporting.',
    )
  }
}

export const fail = (message: string): never => {
  throw new PackageValidationError(message)
}
