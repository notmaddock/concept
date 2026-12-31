import {
  applyUpdate,
  Doc,
  encodeStateAsUpdate,
  Map as YMap,
  XmlElement,
  XmlText,
} from 'yjs'
import { isAssetId } from './assets'
import { validateImageSource } from './image-schema'
import type { AssetId } from './assets'

export interface PersistedNode {
  type: string
  get: (field: string) => unknown
}

export type AssetReferenceCollector = (node: PersistedNode) => Iterable<AssetId>

// Built-in collectors are initialized here so headless package operations and HMR
// use the same registry without importing editor rendering code.
const collectors = new Map<string, AssetReferenceCollector>([
  [
    'image',
    (node) => {
      if (node.get('__imageVersion') !== 1)
        throw new UnsupportedNodeError('image version')
      return [validateImageSource(node.get('__source')).assetId]
    },
  ],
])
const referenceFreeTypes = new Set([
  'root',
  'paragraph',
  'text',
  'linebreak',
  'tab',
  'heading',
  'quote',
  'callout',
  'inline-note',
  'block-note',
  'list',
  'listitem',
  'code',
  'code-highlight',
  'link',
  'autolink',
  'horizontalrule',
  'page',
  'page-content',
  'page-break',
  'table',
  'tablerow',
  'tablecell',
  'table-of-contents',
  'column-layout',
  'column',
])

export class UnsupportedNodeError extends Error {
  readonly code = 'unsupported-node'
  constructor(readonly nodeType: string) {
    super(
      `This document requires support for the “${nodeType}” node before it can be saved.`,
    )
  }
}

// Traversal recurses once per nesting level, so a crafted update must not be able
// to exhaust the call stack with deeply nested shared types.
const maximumNestingDepth = 256

export class DocumentNestingError extends Error {
  readonly code = 'document-nesting'
  constructor(readonly depth: number) {
    super(`Document content nests deeper than ${depth} levels.`)
  }
}

export function registerAssetReferenceCollector(
  type: string,
  collector: AssetReferenceCollector,
) {
  if (collectors.has(type) || referenceFreeTypes.has(type))
    throw new Error(`A reference collector for ${type} is already registered`)
  collectors.set(type, collector)
  return () => {
    if (collectors.get(type) === collector) collectors.delete(type)
  }
}

export function assetReferenceField(
  node: PersistedNode,
  field: string,
): AssetId[] {
  const value = node.get(field)
  if (!isAssetId(value))
    throw new Error(`Invalid asset reference in ${node.type}.${field}`)
  return [value]
}

// Traverses a document the caller owns: yjs materializes the declared root type
// as XmlText on first access, so this must never run against a live document.
export function collectReferencesFromDoc(doc: Doc): AssetId[] {
  const references = new Set<AssetId>()
  if (!doc.share.has('root')) throw new Error('Missing document content')
  const root = doc.get('root', XmlText)
  const visited = new Set<unknown>()
  const visit = (value: unknown, depth: number) => {
    if (visited.has(value)) return
    if (!(
      value instanceof XmlText ||
      value instanceof XmlElement ||
      value instanceof YMap
    ))
      return
    if (depth > maximumNestingDepth)
      throw new DocumentNestingError(maximumNestingDepth)
    visited.add(value)
    const get = (field: string): unknown =>
      value instanceof YMap ? value.get(field) : value.getAttribute(field)
    const type = get('__type')
    if (typeof type === 'string') {
      const collector = collectors.get(type)
      if (collector)
        for (const id of collector({ type, get })) {
          if (!isAssetId(id))
            throw new Error('Invalid collected asset reference')
          references.add(id)
        }
      else if (!referenceFreeTypes.has(type))
        throw new UnsupportedNodeError(type)
    }
    // Lexical binding v1 stores elements as XmlText, decorators as XmlElement,
    // text properties as Y.Map, and child shared types inside XmlText deltas.
    if (value instanceof XmlText)
      for (const delta of value.toDelta()) visit(delta.insert, depth + 1)
    if (value instanceof XmlElement)
      for (const child of value.toArray()) visit(child, depth + 1)
    const slots = get('__slots')
    if (slots instanceof YMap)
      for (const child of slots.values()) visit(child, depth + 1)
  }
  visit(root, 0)
  return [...references]
}

export function collectReferences(update: Uint8Array): ReadonlySet<AssetId> {
  const doc = new Doc()
  try {
    applyUpdate(doc, update)
    return new Set(collectReferencesFromDoc(doc))
  } finally {
    doc.destroy()
  }
}

export function captureDocument(doc: Doc, name: string) {
  const update = encodeStateAsUpdate(doc)
  return {
    name: name.trim() || 'Untitled document',
    update,
    requiredAssets: collectReferences(update),
  }
}
