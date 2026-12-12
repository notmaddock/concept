import type {
  ElementTransformer,
  TextMatchTransformer,
} from '@lexical/markdown'
import { BlockNoteNode, InlineNoteNode } from './NoteNode'

function escape(text: string) {
  return text.replace(/[&<>"'\\`*_{}[\]()#!|~+.-]/g, '\\$&')
}

export const inlineNoteMarkdown: TextMatchTransformer = {
  dependencies: [InlineNoteNode],
  type: 'text-match',
  regExp: /$^/,
  export(node) {
    if (!(node instanceof InlineNoteNode)) return null
    return escape(node.getTextContent())
  },
}

export const blockNoteMarkdown: ElementTransformer = {
  dependencies: [BlockNoteNode],
  type: 'element',
  regExp: /$^/,
  replace: () => {},
  export(node) {
    if (!(node instanceof BlockNoteNode)) return null
    const note = node.getNote()
    if (note?.kind === 'flashcard' || note?.kind === 'details')
      return (
        '> **' +
        escape(note.title) +
        '**\n>\n> ' +
        escape(note.body).replace(/\n/g, '\n> ')
      )
    return node.getTextContent()
  },
}
