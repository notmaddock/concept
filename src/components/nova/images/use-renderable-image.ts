import { useEffect, useState } from 'react'
import { useAssetObjectUrl } from '../media/use-document-asset'
import { prepareImage } from './ingestion'
import type { PreparedImage } from './ingestion'
import type { ImageSource } from '#/lib/documents/image-schema'

export type ImageRenderFailure =
  | { kind: 'decode'; error: unknown }
  | { kind: 'metadata' }

// Bounded module-level cache of prepared images keyed by content-addressed
// assetId. prepareImage returns a plain Blob (no object URLs); the object URL
// is created per-mount by useAssetObjectUrl and revoked on unmount, so caching
// the prepared blob is safe.
const preparationCache = new Map<string, PreparedImage>()
const MAX_CACHE_ENTRIES = 50

function getCachedPreparation(assetId: string): PreparedImage | undefined {
  return preparationCache.get(assetId)
}

function setCachedPreparation(assetId: string, image: PreparedImage) {
  if (preparationCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = preparationCache.keys().next().value
    if (oldestKey !== undefined) preparationCache.delete(oldestKey)
  }
  preparationCache.set(assetId, image)
}

export function useRenderableImage(
  blob: Blob | undefined,
  source: ImageSource,
) {
  const [result, setResult] = useState<{
    blob: Blob
    width: number
    height: number
    prepared?: Blob
    failure?: ImageRenderFailure
  }>()
  useEffect(() => {
    if (!blob) return
    const lifetime = new AbortController()
    const cached = getCachedPreparation(source.assetId)
    if (cached) {
      setResult({
        blob,
        width: source.intrinsicWidth,
        height: source.intrinsicHeight,
        ...(cached.width === source.intrinsicWidth &&
        cached.height === source.intrinsicHeight
          ? { prepared: cached.blob }
          : { failure: { kind: 'metadata' } }),
      })
      return
    }
    void prepareImage(blob, lifetime.signal).then(
      (image) => {
        if (lifetime.signal.aborted) return
        setCachedPreparation(source.assetId, image)
        setResult({
          blob,
          width: source.intrinsicWidth,
          height: source.intrinsicHeight,
          ...(image.width === source.intrinsicWidth &&
          image.height === source.intrinsicHeight
            ? { prepared: image.blob }
            : { failure: { kind: 'metadata' } }),
        })
      },
      (error: unknown) => {
        if (!lifetime.signal.aborted)
          setResult({
            blob,
            width: source.intrinsicWidth,
            height: source.intrinsicHeight,
            failure: { kind: 'decode', error },
          })
      },
    )
    return () => lifetime.abort()
  }, [blob, source.intrinsicWidth, source.intrinsicHeight, source.assetId])
  const current =
    result !== undefined &&
    result.blob === blob &&
    result.width === source.intrinsicWidth &&
    result.height === source.intrinsicHeight
      ? result
      : undefined
  const url = useAssetObjectUrl(current?.prepared)
  return { url, failure: current?.failure }
}
