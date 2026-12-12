import { expect, it } from 'vitest'
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  createEditor,
} from 'lexical'
import { serializeExport } from '#/lib/documents/export'
import { sanitizedHtml } from '../clipboard/html'
import { convertHtml } from '#/lib/documents/import/html'
import { documentNodes } from '../node-registry'
import { $createNoteNode } from './NoteNode'
import { noteText, parseNote } from './note'
import type { Note } from './note'

function fixture() {
  return createEditor({
    nodes: documentNodes,
    onError: (error) => {
      throw error
    },
  })
}

const status: Note = { kind: 'status', color: 'Violet', label: 'A < B' }
const progress: Note = { kind: 'progress', color: 'Green', value: 0 }
const date: Note = { kind: 'date', date: '2024-02-29', format: 'Long' }
const flashcard: Note = {
  kind: 'flashcard',
  title: 'How?',
  body: 'A & B\n<script>ignored</script>',
}
const details: Note = {
  kind: 'details',
  title: 'Details',
  body: 'Part 1\nPart 2',
}

it('keeps calendar days independent of local time and rejects malformed metadata', () => {
  expect(noteText(date)).toBe('Thursday, February 29, 2024')
  expect(parseNote({ ...date, date: '2023-02-29' })).toBeNull()
  expect(parseNote({ ...status, color: 'url(https://example.com)' })).toBeNull()
  expect(parseNote({ ...progress, value: -1 })).toBeNull()
  expect(parseNote({ ...progress, value: 101 })).toBeNull()
  expect(parseNote({ ...details, body: ' ' })).toBeNull()
})

it('preserves inline and block notes through clipboard-safe HTML and exports readable text', async () => {
  const editor = fixture()
  editor.update(
    () => {
      $getRoot().append(
        $createParagraphNode().append(
          $createTextNode('Start '),
          $createNoteNode(status),
          $createNoteNode(progress),
          $createNoteNode(date),
        ),
        $createNoteNode(flashcard),
        $createNoteNode(details),
      )
    },
    { discrete: true },
  )
  const { content } = await serializeExport(editor, 'Test', 'html')
  expect(content).not.toContain('<script>')
  const document = sanitizedHtml(content)
  expect(document.querySelectorAll('details')).toHaveLength(2)
  expect(document.querySelector('time')?.dateTime).toBe(date.date)
  const restored = fixture()
  restored.update(() => convertHtml(document.body.innerHTML, restored), {
    discrete: true,
  })
  const children = restored.getEditorState().toJSON().root.children
  expect(children).toMatchObject([
    {
      type: 'paragraph',
      children: [
        { text: 'Start ' },
        ...[status, progress, date].map((note) => ({
          type: 'inline-note',
          $: { note },
        })),
      ],
    },
    ...[flashcard, details].map((note) => ({
      type: 'block-note',
      $: { note },
    })),
  ])
  const markdown = await serializeExport(editor, 'Test', 'markdown')
  expect(markdown.content).toContain('> **How?**')
  expect(markdown.content).toContain('> Part 2')
  expect(markdown.content).toContain('0%')
  const text = await serializeExport(editor, 'Test', 'text')
  expect(text.content).toContain('A < B0%Thursday, February 29, 2024')
  expect(text.content).toContain(noteText(flashcard))
})
