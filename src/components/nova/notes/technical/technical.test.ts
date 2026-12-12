import { expect, it } from 'vitest'
import { createEditor } from 'lexical'
import { serializeExport } from '#/lib/documents/export'
import { convertMarkdown } from '#/lib/documents/import/markdown'
import { convertHtml } from '#/lib/documents/import/html'
import { sanitizedHtml } from '../../clipboard/html'
import { documentNodes } from '../../node-registry'
import { diagramImage } from './diagram'

function fromMarkdown(source: string) {
  const editor = createEditor({
    nodes: documentNodes,
    onError: (error) => {
      throw error
    },
  })
  editor.update(() => convertMarkdown(source, editor), { discrete: true })
  return editor
}

it('round trips Mermaid fences and inline and multiline math while leaving currency and code alone', async () => {
  const input = [
    'Cost $5 and $10.',
    'Use $v = d/t$ or $x_i^2$.',
    '$$\\sqrt{2}$$',
    '$$\n\\frac{1}{2} + \\frac{1}{2}\n$$',
    '```mermaid\nflowchart LR\n A --> B\n```',
    '```js\nconst a = "$no$"\n```',
  ].join('\n\n')
  const editor = fromMarkdown(input)
  const children = editor.getEditorState().toJSON().root.children
  expect(children).toMatchObject([
    { type: 'paragraph', children: [{ text: 'Cost $5 and $10.' }] },
    {
      type: 'paragraph',
      children: [
        { text: 'Use ' },
        { type: 'inline-note', $: { note: { source: 'v = d/t' } } },
        { text: ' or ' },
        { type: 'inline-note', $: { note: { source: 'x_i^2' } } },
        { text: '.' },
      ],
    },
    {
      type: 'block-note',
      $: { note: { kind: 'equation', source: '\\sqrt{2}' } },
    },
    {
      type: 'block-note',
      $: { note: { kind: 'equation', source: '\\frac{1}{2} + \\frac{1}{2}' } },
    },
    {
      type: 'block-note',
      $: { note: { kind: 'diagram', source: 'flowchart LR\n A --> B' } },
    },
    { type: 'code' },
  ])
  const file = await serializeExport(editor, 'Test', 'markdown')
  expect(file.notice).toBeUndefined()
  expect(file.content).toContain('Use $v = d/t$ or $x_i^2$.')
  expect(file.content).toContain('```mermaid\nflowchart LR\n A --> B\n```')
  expect(fromMarkdown(file.content).getEditorState().toJSON()).toEqual(
    editor.getEditorState().toJSON(),
  )
})

it('writes standalone MathML and recovers the TeX from sanitized HTML', async () => {
  const editor = fromMarkdown('Inline $a^2$.\n\n$$\\frac{1}{2}$$')
  const { content, notice } = await serializeExport(editor, 'Math', 'html')
  expect(notice).toBeUndefined()
  const output = new DOMParser().parseFromString(content, 'text/html')
  expect(output.querySelectorAll('math')).toHaveLength(2)
  expect(output.querySelector('mfrac')).not.toBeNull()
  const restored = createEditor({ nodes: documentNodes })
  restored.update(
    () => convertHtml(sanitizedHtml(content).body.innerHTML, restored),
    { discrete: true },
  )
  expect((await serializeExport(restored, 'Math', 'markdown')).content).toBe(
    'Inline $a^2$.\n\n$$\n\\frac{1}{2}\n$$',
  )
})

it('leaves unsupported source readable and limits input before running layout', async () => {
  await expect(
    diagramImage('flowchart TD\n' + 'A-->B\n'.repeat(121)),
  ).rejects.toThrow('120')
  const editor = fromMarkdown(
    '```mermaid\nunsupportedChart\n```\n\n$$\\notACommand$$',
  )
  const file = await serializeExport(editor, 'Test', 'html')
  expect(file.notice).toContain('source')
  expect(file.content).toContain('unsupportedChart')
  expect(file.content).toContain('\\notACommand')
})
