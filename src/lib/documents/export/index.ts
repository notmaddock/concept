import { $getRoot, $isElementNode } from 'lexical'
import type { DocumentAssetResolver } from '../asset-session'
import { imageElements, resolveImageData } from '../image-transfer'
import type { LexicalEditor, LexicalNode } from 'lexical'
import type { ExportFormat } from '../formats'
import { documentFormats } from '../formats'

export type { ExportFormat }

export type ExportFile = {
  content: string
  extension: string
  mime: string
  notice?: string
}

const serializers: Record<
  ExportFormat,
  (
    editor: LexicalEditor,
    name: string,
    resolver?: DocumentAssetResolver,
  ) => Promise<{ content: string; notice?: string }>
> = {
  text: async (editor) => ({
    // Read blocks individually so dynamic labels are current and adjacent
    // decorators do not run together in plain text.
    content: editor.getEditorState().read(() =>
      $getRoot()
        .getChildren()
        .map((block) => block.getTextContent())
        .join('\n\n'),
    ),
  }),
  markdown: async (editor) => {
    // Deferred import to avoid bundling Markdown transformers during initial load
    const [
      { exportMarkdown },
      { $isImageNode },
      { $isColumnLayoutNode },
      { $isTableCellNode },
      { NoteNode },
    ] = await Promise.all([
      import('./markdown'),
      import('#/components/nova/nodes/ImageNode'),
      import('#/components/nova/columns/ColumnLayoutNode'),
      import('@lexical/table'),
      import('#/components/nova/notes/NoteNode'),
    ])
    const state = editor.getEditorState()
    return state.read(() => {
      const features = {
        images: false,
        columns: false,
        mergedCells: false,
        notes: false,
      }
      const visit = (node: LexicalNode) => {
        if ($isImageNode(node)) features.images = true
        if (node instanceof NoteNode) {
          const note = node.getNote()
          if (note && !('source' in note)) features.notes = true
        }
        if ($isColumnLayoutNode(node)) features.columns = true
        if (
          $isTableCellNode(node) &&
          (node.getColSpan() > 1 || node.getRowSpan() > 1)
        )
          features.mergedCells = true
        if ($isElementNode(node)) node.getChildren().forEach(visit)
      }
      visit($getRoot())
      const differences = [
        features.images ? 'represents images as alt text' : null,
        features.notes ? 'converts interactive notes to text' : null,
        features.columns ? 'exports columns in reading order' : null,
        features.mergedCells ? 'flattens merged cells' : null,
      ].filter((difference) => difference !== null)
      const summary = new Intl.ListFormat('en').format(differences)
      return {
        content: exportMarkdown(editor),
        notice: summary
          ? `Markdown ${summary}. Use HTML or Concept to preserve the original formatting.`
          : undefined,
      }
    })
  },
  html: async (editor, name, resolver) => {
    // Deferred import to avoid bundling HTML export generator during initial load
    const { exportHtml } = await import('./html')
    const state = editor.getEditorState()
    const html = state.read(() => exportHtml(editor, name))
    const output = new DOMParser().parseFromString(html, 'text/html')
    const images = imageElements(output)
    const missing = output.querySelector('[data-concept-note]')
      ? await (
          await import('#/components/nova/notes/technical/technical-export')
        ).renderTechnicalExports(output)
      : 0
    const data = await resolveImageData(
      images.map(({ id }) => id),
      resolver,
    )
    for (const { element, id } of images) element.src = data.get(id)!
    return {
      content: `<!doctype html>\n${output.documentElement.outerHTML}`,
      notice: missing
        ? 'Some equations or diagrams could not be rendered. Their source was preserved.'
        : undefined,
    }
  },
}

export async function serializeExport(
  editor: LexicalEditor,
  name: string,
  format: ExportFormat,
  resolver?: DocumentAssetResolver,
): Promise<ExportFile> {
  const spec = documentFormats[format]
  const result = await serializers[format](editor, name, resolver)
  return {
    content: result.content,
    extension: spec.extension,
    mime: spec.mime,
    notice: result.notice,
  }
}

export function exportFilename(name: string, extension: string) {
  const safeName = Array.from(name, (character) =>
    character.charCodeAt(0) < 32 || /[<>:"/\\|?*]/.test(character)
      ? '_'
      : character,
  )
    .join('')
    .replace(/[. ]+$/, '')
  return `${safeName || 'Untitled document'}.${extension}`
}

export function downloadExport(
  name: string,
  file: Omit<ExportFile, 'content'> & { content: string | Blob },
) {
  const url = URL.createObjectURL(new Blob([file.content], { type: file.mime }))
  const link = document.createElement('a')
  link.href = url
  link.download = exportFilename(name, file.extension)
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
