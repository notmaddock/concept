import { sketchImage } from './sketch/sketch'
import { exportNumbers } from './numbers/number-export'
import { inlineNote, noteText, parseNote } from './note'
import type { Note } from './note'

export function readNoteElement(element: HTMLElement) {
  const data = element.dataset.conceptNote
  if (!data || data.length > 120000) return null
  try {
    return parseNote(JSON.parse(decodeURIComponent(data)))
  } catch {
    return null
  }
}

export function exportNote(document: Document, note: Note) {
  const element = document.createElement(inlineNote(note) ? 'span' : 'figure')
  element.dataset.conceptNote = encodeURIComponent(JSON.stringify(note))
  element.dataset.noteKind = note.kind
  if ('color' in note) element.dataset.noteColor = note.color
  if (note.kind === 'calculation' || note.kind === 'plot')
    exportNumbers(element, note)
  else if (note.kind === 'sketch') {
    const image = document.createElement('img')
    image.dataset.sketch = ''
    image.src = sketchImage(note)
    image.alt = note.description || 'Sketch'
    element.append(image)
  } else if ('source' in note) {
    const code = document.createElement(
      note.kind === 'inline-equation' ? 'code' : 'pre',
    )
    code.textContent = note.source
    element.append(code)
  } else if (note.kind === 'flashcard' || note.kind === 'details') {
    const details = document.createElement('details')
    const title = document.createElement('summary')
    title.textContent = note.title
    const body = document.createElement('div')
    body.dataset.noteBody = ''
    body.textContent = note.body
    details.append(title, body)
    details.open = true
    element.append(details)
  } else if (note.kind === 'date') {
    const time = document.createElement('time')
    time.dateTime = note.date
    time.textContent = noteText(note)
    element.append(time)
  } else {
    if (note.kind === 'progress') {
      const progress = document.createElement('progress')
      progress.max = 100
      progress.value = note.value
      progress.setAttribute('aria-label', 'Progress')
      element.append(progress)
    }
    element.append(noteText(note))
  }
  return element
}
