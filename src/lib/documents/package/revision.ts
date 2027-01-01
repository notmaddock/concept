import { assetId } from '../assets'
import type { RevisionSnapshot } from './types'

const encoder = new TextEncoder()

const compareIds = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

export async function snapshotRevision(
  snapshot: RevisionSnapshot,
): Promise<string> {
  const name = snapshot.name.trim() || 'Untitled document'
  const update = snapshot.update
  const assets = snapshot.assets
    .map(({ descriptor }) => ({
      id: descriptor.id,
      mediaType: descriptor.mediaType,
      byteLength: descriptor.byteLength,
    }))
    .sort((a, b) => compareIds(a.id, b.id))
  const requiredFeatures = [...snapshot.requiredFeatures].sort()
  const canonical = JSON.stringify({
    format: 'concept',
    version: 2,
    encoding: 'yjs-update-v1',
    name,
    document: await assetId(update),
    assets,
    requiredFeatures,
  })
  return (await assetId(encoder.encode(canonical))).slice(7)
}
