import { applyUpdate, Doc } from 'yjs'
import { normalizeDocumentName } from '../limits'
import type { PackageLimits } from '../limits'
import { PackageSizeError, PackageValidationError, fail } from './errors'

const supportedFeatures = new Set<string>()

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)

export const isValidLength = (
  value: unknown,
  maximum: number,
): value is number =>
  Number.isSafeInteger(value) &&
  (value as number) >= 0 &&
  (value as number) <= maximum

export function normalizeName(value: unknown, limits: PackageLimits): string {
  const name =
    typeof value === 'string' ? normalizeDocumentName(value, limits) : undefined
  if (name === undefined) return fail('Invalid document name')
  return name
}

export function validateFeatures(
  value: unknown,
  limits: PackageLimits,
): string[] {
  if (!Array.isArray(value) || value.length > limits.features)
    return fail('Invalid required features')
  const result: string[] = []
  for (const feature of value) {
    if (
      typeof feature !== 'string' ||
      !feature ||
      feature.length > limits.featureCharacters ||
      result.includes(feature)
    )
      fail('Invalid required feature')
    result.push(feature)
  }
  return result.sort()
}

export function unsupportedFeatures(features: string[]): string[] {
  return features.filter((feature) => !supportedFeatures.has(feature))
}

// Returns the parsed document so callers can read its shared types without
// applying the same update to a second Doc.
export function validateUpdate(update: Uint8Array, limits: PackageLimits): Doc {
  if (update.byteLength > limits.documentBytes)
    throw new PackageSizeError(
      'The document content exceeds the size limit. Split it into separate documents.',
    )
  const doc = new Doc()
  try {
    applyUpdate(doc, update)
    if (!doc.share.has('root')) fail('Missing document content')
    return doc
  } catch (error) {
    doc.destroy()
    if (error instanceof PackageValidationError) throw error
    return fail('Invalid Yjs document')
  }
}
