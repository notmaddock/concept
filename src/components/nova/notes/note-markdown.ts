import { inputLimit } from './limits'
import type {
  MultilineElementTransformer,
  TextMatchTransformer,
} from '@lexical/markdown'
import { parseNote } from './note'
import { $createNoteNode, BlockNoteNode, InlineNoteNode } from './NoteNode'

function escape(text: string) {
  return text.replace(/[&<>"'\\`*_{}[\]()#!|~]/g, '\\$&')
}

export const inlineNoteMarkdown: TextMatchTransformer = {
  dependencies: [InlineNoteNode],
  type: 'text-match',
  regExp: /$^/,
  importRegExp: /(?<![\\$])\$(?![\s$])((?:\\.|[^$\\\n])+?)(?<!\s)\$(?![\d$])/,
  replace(node, match) {
    const note = parseNote({ kind: 'inline-equation', source: match[1] })
    if (note) node.replace($createNoteNode(note))
  },
  export(node) {
    if (!(node instanceof InlineNoteNode)) return null
    const note = node.getNote()
    if (note?.kind === 'inline-equation') return '$' + note.source + '$'
    return escape(node.getTextContent())
  },
}

export const blockNoteMarkdown: MultilineElementTransformer = {
  dependencies: [BlockNoteNode],
  type: 'multiline-element',
  regExpStart: /^ {0,3}(?:`{3,}mermaid\s*$|\$\$)/i,
  handleImportAfterStartMatch({ lines, startLineIndex, rootNode }) {
    const line = lines[startLineIndex].trim()
    const diagram = line.startsWith('`')
    const marker = diagram ? line.slice(0, -7) : '$$'
    let end = startLineIndex
    let source = ''
    if (!diagram && line.length > 4 && line.endsWith('$$'))
      source = line.slice(2, -2)
    else {
      if (!diagram && line !== '$$') return null
      const max = diagram ? inputLimit.diagram : inputLimit.equation
      let size = 0
      while (++end < lines.length && lines[end].trim() !== marker) {
        size += lines[end].length + 1
        if (size > max + 1) return null
      }
      if (end >= lines.length) return null
      source = lines.slice(startLineIndex + 1, end).join('\n')
    }
    const note = parseNote({ kind: diagram ? 'diagram' : 'equation', source })
    if (!note) return null
    rootNode.append($createNoteNode(note))
    return [true, end]
  },
  replace: () => {},
  export(node) {
    if (!(node instanceof BlockNoteNode)) return null
    const note = node.getNote()
    if (note?.kind === 'sketch') return escape(node.getTextContent())
    if (note?.kind === 'calculation' || note?.kind === 'plot')
      return node
        .getTextContent()
        .split('\n')
        .map((line) => '    ' + line)
        .join('\n')
    if (note?.kind === 'equation') return '$$\n' + note.source + '\n$$'
    if (note?.kind === 'diagram') {
      const fence = '`'.repeat(
        Math.max(
          3,
          ...Array.from(note.source.matchAll(/`+/g), (m) => m[0].length + 1),
        ),
      )
      return fence + 'mermaid\n' + note.source + '\n' + fence
    }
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
