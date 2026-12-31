import { documentNodes } from '#/components/nova/node-registry'
import {
  prepareHtmlImages,
  sanitizedHtml,
} from '#/components/nova/clipboard/html'
import { describeAsset } from '../assets'
import type { AssetRecord } from '../assets'
import { captureDocument } from '../references'
import type { LexicalEditor } from 'lexical'
import { $createParagraphNode, $createTextNode, $getRoot } from 'lexical'
import type { ImportFormat } from '../formats'
import { importFormats } from '../formats'
import { captureSnapshot } from '../working'
import { imageTransferLimits } from '../image-transfer'
import { packageLimits } from '../limits'
import type { MarkdownWarning } from '../markdown-transformers'
import { createHeadlessEditorSession } from '../headless-editor'

type ConverterFn = (
  content: string | Document,
  editor: LexicalEditor,
) => MarkdownWarning[] | void

const converters: Record<ImportFormat, () => Promise<ConverterFn>> = {
  markdown: async () => {
    // Deferred import to avoid bundling Markdown transformers during initial load
    const { convertMarkdown } = await import('./markdown')
    return (content, editor) => {
      if (typeof content !== 'string') return
      return convertMarkdown(content, editor)
    }
  },
  html: async () => {
    // Deferred import to avoid bundling HTML import parser during initial load
    const { convertHtml } = await import('./html')
    return convertHtml
  },
  text: async () => (content) => {
    if (typeof content !== 'string') return
    const lines = content.replace(/\r\n?/g, '\n').split('\n')
    if (lines.length > imageTransferLimits.nodes)
      throw new Error('Import file is too large.')
    for (const line of lines)
      $getRoot().append($createParagraphNode().append($createTextNode(line)))
  },
}

async function prepareHtmlAssets(content: string) {
  const html = sanitizedHtml(content)
  const { images } = await prepareHtmlImages(html)
  const described = await Promise.all(
    images.map(async (image) => {
      const descriptor = await describeAsset(image.blob)
      image.element.setAttribute(
        'data-concept-image-source',
        JSON.stringify({
          assetId: descriptor.id,
          intrinsicWidth: image.intrinsicWidth,
          intrinsicHeight: image.intrinsicHeight,
        }),
      )
      return { descriptor, blob: image.blob }
    }),
  )
  return { content: html, assets: described }
}

export async function convertImport(file: File, format: ImportFormat) {
  const definition = importFormats.find((item) => item.id === format)
  if (
    !definition?.extensions.some((extension) =>
      file.name.toLowerCase().endsWith(extension),
    )
  )
    throw new Error(`Choose a ${definition?.label ?? 'supported'} file.`)
  const byteLimit =
    format === 'html'
      ? imageTransferLimits.bytes * 3
      : packageLimits.documentBytes
  if (file.size > byteLimit) throw new Error('Import file is too large.')
  const raw = await file.text()
  if (raw.length > byteLimit) throw new Error('Import file is too large.')

  const { content, assets } =
    format === 'html'
      ? await prepareHtmlAssets(raw)
      : { content: raw, assets: [] }

  const name = file.name.replace(/\.[^.]+$/, '').trim() || 'Untitled document'
  const convert = await converters[format]()
  return buildSnapshot(name, (editor) => convert(content, editor), assets)
}

export async function buildSnapshot(
  name: string,
  populate: (editor: LexicalEditor) => MarkdownWarning[] | void,
  assets: AssetRecord[] = [],
) {
  const session = createHeadlessEditorSession({
    namespace: 'document-import',
    id: 'import',
    nodes: documentNodes,
  })
  try {
    let warnings: MarkdownWarning[] = []
    session.editor.update(
      () => {
        $getRoot().clear()
        warnings = populate(session.editor) ?? []
        if ($getRoot().isEmpty()) $getRoot().append($createParagraphNode())
      },
      { discrete: true },
    )
    if (assets.length) {
      const captured = captureDocument(session.doc, name)
      return {
        name: captured.name,
        update: captured.update,
        assets,
        requiredFeatures: [],
        warnings,
      }
    }
    return { ...(await captureSnapshot(name, session.doc)), warnings }
  } finally {
    session.cleanup()
  }
}
