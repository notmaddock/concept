import {
  $createLineBreakNode,
  $createTextNode,
  $getRoot,
  createEditor,
} from 'lexical'
import { expect, it } from 'vitest'
import { serializeExport } from '#/lib/documents/export'
import { $createCalloutNode, CalloutNode } from './CalloutNode'

it('exports accessible callouts with inline formatting and quoted lines', async () => {
  const editor = createEditor({ nodes: [CalloutNode] })
  editor.update(
    () => {
      $getRoot().append(
        $createCalloutNode('Caution').append(
          $createTextNode('One').toggleFormat('bold'),
          $createLineBreakNode(),
          $createTextNode('Two'),
        ),
      )
    },
    { discrete: true },
  )
  const html = (await serializeExport(editor, 'Test', 'html')).content
  const aside = new DOMParser()
    .parseFromString(html, 'text/html')
    .querySelector('aside')
  expect(aside?.dataset.conceptCallout).toBe('Caution')
  expect(aside?.getAttribute('aria-label')).toBe('Caution')
  expect(aside?.querySelector('strong')?.textContent).toBe('One')
  expect((await serializeExport(editor, 'Test', 'markdown')).content).toBe(
    '> [!CAUTION]\n> **One**\n> Two',
  )
})
