import { readNoteElement } from '../note-html'
import { diagramImage } from './diagram'
import type { TechnicalNote } from '../note'

export async function validateSource(note: TechnicalNote) {
  if (note.kind === 'diagram') {
    await diagramImage(note.source)
    return
  }
  const { equationMarkup } = await import('./equation')
  equationMarkup(note.source, note.kind === 'equation')
}

export async function renderTechnicalExports(document: Document) {
  let missing = 0
  for (const element of document.querySelectorAll<HTMLElement>(
    '[data-concept-note]',
  )) {
    const note = readNoteElement(element)
    if (!note || !('source' in note)) continue
    try {
      if (note.kind === 'diagram') {
        const image = document.createElement('img')
        image.src = await diagramImage(note.source)
        image.alt = 'Mermaid diagram: ' + note.source
        image.dataset.diagram = ''
        element.replaceChildren(image)
      } else {
        const { equationMarkup } = await import('./equation')
        element.innerHTML = equationMarkup(
          note.source,
          note.kind === 'equation',
          true,
        )
        element.setAttribute('role', 'math')
        element.setAttribute('aria-label', note.source)
      }
    } catch {
      // Keep the original source when an imported expression is unsupported.
      missing++
    }
  }
  return missing
}
