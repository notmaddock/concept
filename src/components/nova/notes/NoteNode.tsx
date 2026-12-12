import {
  $create,
  $getDocument,
  $getState,
  $setState,
  createState,
  DecoratorNode,
} from 'lexical'
import type { DOMConversionMap, DOMExportOutput } from 'lexical'
import type { JSX } from 'react'
import { noteText, inlineNote, parseNote } from './note'
import type { Note } from './note'
import { exportNote, readNoteElement } from './note-html'
import { $displayNote } from './checklist'
import { NoteView } from './NoteView'

const noteState = createState('note', { parse: parseNote })

function noteImport(inline: boolean): DOMConversionMap {
  return {
    [inline ? 'span' : 'figure']: (element) => {
      const note = readNoteElement(element)
      if (!note || inlineNote(note) !== inline) return null
      return {
        priority: 3,
        conversion: () => ({ node: $createNoteNode(note), after: () => [] }),
      }
    },
  }
}

export abstract class NoteNode extends DecoratorNode<JSX.Element> {
  getNote(): Note | null {
    const note = $getState(this, noteState)
    return note && inlineNote(note) === this.isInline() ? note : null
  }

  setNote(note: Note) {
    if (inlineNote(note) !== this.isInline())
      throw new Error('Invalid note placement.')
    return $setState(this, noteState, note)
  }

  getTextContent(): string {
    const note = $displayNote(this.getNote())
    return note ? noteText(note) : '[Unsupported content]'
  }

  createDOM() {
    return $getDocument().createElement(this.isInline() ? 'span' : 'div')
  }

  updateDOM() {
    return false
  }

  exportDOM(): DOMExportOutput {
    const note = $displayNote(this.getNote())
    return {
      element: note
        ? exportNote($getDocument(), note)
        : $getDocument().createTextNode(this.getTextContent()),
    }
  }

  decorate() {
    const note = this.getNote()
    return note ? (
      <NoteView nodeKey={this.getKey()} note={note} />
    ) : (
      <span>{this.getTextContent()}</span>
    )
  }
}

export class InlineNoteNode extends NoteNode {
  $config() {
    return this.config('inline-note', { extends: DecoratorNode })
  }

  static importDOM() {
    return noteImport(true)
  }

  isInline() {
    return true
  }
}

export class BlockNoteNode extends NoteNode {
  $config() {
    return this.config('block-note', { extends: DecoratorNode })
  }

  static importDOM() {
    return noteImport(false)
  }

  isInline() {
    return false
  }
}

export function $createNoteNode(note: Note) {
  const node = inlineNote(note)
    ? $create(InlineNoteNode)
    : $create(BlockNoteNode)
  return node.setNote(note)
}
