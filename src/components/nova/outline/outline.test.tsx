import { ContentEditable } from '@lexical/react/LexicalContentEditable'
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext'
import { LexicalExtensionComposer } from '@lexical/react/LexicalExtensionComposer'
import { buildEditorFromExtensions } from '@lexical/extension'
import {
  $createHeadingNode,
  $isHeadingNode,
  HeadingNode,
  RichTextExtension,
} from '@lexical/rich-text'
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  createEditor,
  defineExtension,
} from 'lexical'
import type { EditorState, LexicalEditor, NodeKey } from 'lexical'
import { act, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'
import { serializeExport } from '#/lib/documents/export'
import { convertHtml } from '#/lib/documents/import/html'
import { $setPageSetup, DEFAULT_PAGE_SETUP } from '#/lib/documents/page-setup'
import { $createPageNode, $isPageNode, PageNode } from '../pages/PageNode'
import { PageContentNode } from '../pages/PageContentNode'
import { DocumentOutlinePlugin } from './DocumentOutlinePlugin'
import {
  $createTableOfContentsNode,
  $isTableOfContentsNode,
  TableOfContentsNode,
} from './TableOfContentsNode'
import { $readOutline, nestOutline, readOutline } from './outline'
import { HeadingNavigationPlugin } from './HeadingNavigationPlugin'
import { TableOfContentsExtension } from './table-of-contents-extension'
import { INSERT_TABLE_OF_CONTENTS_COMMAND } from './commands'

const testExtension = defineExtension({
  name: 'test-outline',
  dependencies: [RichTextExtension, TableOfContentsExtension],
  nodes: [TableOfContentsNode],
})

function EditorRef({
  setEditor,
}: {
  setEditor: (editor: LexicalEditor) => void
}) {
  const [editor] = useLexicalComposerContext()
  useEffect(() => {
    setEditor(editor)
  }, [editor, setEditor])
  return null
}

function appendHeadings() {
  $getRoot().append(
    $createHeadingNode('h2').append($createTextNode('Shared heading')),
    $createHeadingNode('h5').append($createTextNode('Nested [entry]')),
    $createHeadingNode('h3').append($createTextNode('   ')),
    $createHeadingNode('h2').append($createTextNode('Shared heading')),
  )
}

describe('document outline and table of contents', () => {
  it('updates both navigation views as headings change and navigates in view-only mode', async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    const host = document.createElement('div')
    const sidebar = document.createElement('aside')
    document.body.append(host, sidebar)
    const root = createRoot(host)
    let editor!: LexicalEditor
    try {
      await act(async () => {
        root.render(
          <LexicalExtensionComposer
            extension={testExtension}
            contentEditable={<ContentEditable />}
          >
            <EditorRef setEditor={(value) => (editor = value)} />
            <HeadingNavigationPlugin ready />
            <DocumentOutlinePlugin container={sidebar} />
          </LexicalExtensionComposer>,
        )
      })
      expect(sidebar.textContent).toContain(
        'Add headings to build the outline.',
      )
      await act(async () =>
        editor.update(
          () => {
            const paragraph = $createParagraphNode()
            $getRoot().clear().append(paragraph)
            paragraph.selectStart()
            expect(
              editor.dispatchCommand(
                INSERT_TABLE_OF_CONTENTS_COMMAND,
                undefined,
              ),
            ).toBe(true)
          },
          { discrete: true },
        ),
      )
      expect(host.textContent).toContain(
        'Add headings to build the table of contents.',
      )
      await act(async () => editor.update(appendHeadings, { discrete: true }))
      const block = host.querySelector('nav')!
      expect(block.querySelectorAll('li > ul a')).toHaveLength(1)
      expect(block.querySelector('p')).toBeNull()
      expect(sidebar.querySelectorAll('a')).toHaveLength(3)
      const duplicateLinks = [...sidebar.querySelectorAll('a')].filter(
        (anchor) => anchor.textContent === 'Shared heading',
      )
      expect(duplicateLinks.map((anchor) => anchor.hash)).toEqual([
        `#${host.querySelectorAll('h2')[0].id}`,
        `#${host.querySelectorAll('h2')[1].id}`,
      ])

      const originalHeading = host.querySelector('h2')!
      const originalId = originalHeading.id
      await act(async () =>
        editor.update(
          () => {
            const first = $getRoot().getChildren().find($isHeadingNode)!
            first.clear()
            $getRoot().append(
              $createHeadingNode('h2').append(
                $createTextNode('Shared heading'),
              ),
            )
          },
          { discrete: true },
        ),
      )
      expect(originalHeading.id).toBe('')
      expect(host.querySelector(`#${originalId}`)).toBeNull()
      await act(async () =>
        editor.update(
          () => {
            const headings = $getRoot().getChildren().filter($isHeadingNode)
            headings.at(-1)!.remove()
            headings[0].append($createTextNode('Shared heading'))
          },
          { discrete: true },
        ),
      )
      expect(originalHeading.id).toBe(originalId)

      await act(async () => {
        editor.update(
          () => {
            const [first, nested, blank, last] = $getRoot()
              .getChildren()
              .filter($isHeadingNode)
            nested.clear().append($createTextNode('Renamed'))
            first.insertBefore(last)
            first.remove()
            blank.remove()
          },
          { discrete: true },
        )
        editor.setEditable(false)
      })
      expect(block.querySelector('button')).toBeNull()
      expect(
        editor.dispatchCommand(INSERT_TABLE_OF_CONTENTS_COMMAND, undefined),
      ).toBe(false)
      const heading = host.querySelector('h5')!
      const scroll = vi.fn()
      heading.scrollIntoView = scroll
      const anchor = sidebar.querySelector<HTMLElement>(
        `a[href="#${heading.id}"]`,
      )!
      expect(anchor.textContent).toBe('Renamed')
      expect(block.querySelector('ul ul a')?.textContent).toBe('Renamed')
      await act(async () => anchor.click())
      expect(document.activeElement).toBe(heading)
      expect(scroll).toHaveBeenCalledWith({ block: 'start', inline: 'nearest' })

      await act(async () => editor.setEditable(true))
      await act(async () => block.querySelector('button')!.click())
      expect(host.querySelector('nav')).toBeNull()
      expect(sidebar.querySelectorAll('a')).toHaveLength(2)
    } finally {
      await act(async () => root.unmount())
      window.history.replaceState(null, '', window.location.pathname)
      host.remove()
      sidebar.remove()
    }
  })

  it('preserves a native block through JSON and HTML, and exports a hierarchical snapshot', async () => {
    const editor = createEditor({ nodes: [HeadingNode, TableOfContentsNode] })
    editor.update(
      () => {
        $getRoot().append($createTableOfContentsNode())
        appendHeadings()
      },
      { discrete: true },
    )
    const state = editor.parseEditorState(
      JSON.stringify(editor.getEditorState()),
    )
    expect(
      state.read(() => $isTableOfContentsNode($getRoot().getFirstChild())),
    ).toBe(true)

    const { content: html } = await serializeExport(editor, 'Outline', 'html')
    const output = new DOMParser().parseFromString(html, 'text/html')
    const links = [...output.querySelectorAll('nav a')]
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '#concept-heading-1',
      '#concept-heading-2',
      '#concept-heading-3',
    ])
    expect(
      links.map(
        (link) => output.querySelector(link.getAttribute('href')!)?.textContent,
      ),
    ).toEqual(['Shared heading', 'Nested [entry]', 'Shared heading'])

    const { content: markdown } = await serializeExport(
      editor,
      'Outline',
      'markdown',
    )
    expect(markdown).toContain(
      '- Shared heading\n  - Nested \\[entry\\]\n- Shared heading',
    )
    const restored = createEditor({ nodes: [HeadingNode, TableOfContentsNode] })
    restored.update(() => convertHtml(html, restored), { discrete: true })
    restored.getEditorState().read(() => {
      expect(
        $getRoot().getChildren().filter($isTableOfContentsNode),
      ).toHaveLength(1)
      expect($readOutline().map(({ text }) => text)).toEqual([
        'Shared heading',
        'Nested [entry]',
        'Shared heading',
      ])
      expect($getRoot().getTextContent()).not.toContain('Table of contents')
    })
  })
})

describe('shared outline reads', () => {
  it('walks the document once per committed state with navigation and the outline mounted', async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    const host = document.createElement('div')
    const sidebar = document.createElement('aside')
    document.body.append(host, sidebar)
    const root = createRoot(host)
    let editor!: LexicalEditor
    const editorStateClass = createEditor().getEditorState()
      .constructor as unknown as { prototype: EditorState }
    const readSpy = vi.spyOn(editorStateClass.prototype, 'read')
    const traversals = () =>
      readSpy.mock.calls.filter(([callback]) => callback === $readOutline)
        .length
    let observer: MutationObserver | undefined
    try {
      await act(async () => {
        root.render(
          <LexicalExtensionComposer
            extension={testExtension}
            contentEditable={<ContentEditable />}
          >
            <EditorRef setEditor={(value) => (editor = value)} />
            <HeadingNavigationPlugin ready />
            <DocumentOutlinePlugin container={sidebar} />
          </LexicalExtensionComposer>,
        )
      })
      readSpy.mockClear()

      await act(async () => editor.update(appendHeadings, { discrete: true }))
      expect(traversals()).toBe(1)
      const links = [...sidebar.querySelectorAll('a')]
      expect(links.map((link) => link.textContent)).toEqual([
        'Shared heading',
        'Nested [entry]',
        'Shared heading',
      ])
      const headings = [...host.querySelectorAll('h1,h2,h3,h4,h5,h6')]
      const linked = headings.filter((heading) => heading.id)
      expect(linked.map((heading) => heading.id)).toEqual(
        links.map((link) => link.hash.slice(1)),
      )
      expect(new Set(linked.map((heading) => heading.id)).size).toBe(3)
      expect(headings.filter((heading) => !heading.id)).toHaveLength(1)

      const mutations: MutationRecord[] = []
      observer = new MutationObserver((records) => mutations.push(...records))
      observer.observe(host, {
        subtree: true,
        attributes: true,
        attributeFilter: ['id', 'tabindex'],
      })
      const headingMutations = () =>
        mutations.filter(
          (record) => record.target instanceof HTMLHeadingElement,
        )

      await act(async () =>
        editor.update(() => $getRoot().append($createParagraphNode()), {
          discrete: true,
        }),
      )
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(traversals()).toBe(2)
      expect(headingMutations()).toEqual([])

      const firstHeading = host.querySelector('h2')!
      const firstId = firstHeading.id
      await act(async () =>
        editor.update(
          () => {
            const first = $getRoot().getChildren().find($isHeadingNode)!
            first.clear().append($createTextNode('Renamed'))
          },
          { discrete: true },
        ),
      )
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(traversals()).toBe(3)
      expect(firstHeading.id).toBe(firstId)
      expect(
        [...sidebar.querySelectorAll('a')].some(
          (link) => link.textContent === 'Renamed',
        ),
      ).toBe(true)
      expect(headingMutations()).toEqual([])

      await act(async () =>
        editor.update(
          () =>
            $getRoot().append(
              $createHeadingNode('h2').append($createTextNode('Added')),
            ),
          { discrete: true },
        ),
      )
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(traversals()).toBe(4)
      const added = [...host.querySelectorAll('h2')].at(-1)!
      expect(added.id).not.toBe('')
      const addedMutations = headingMutations()
      expect(addedMutations.length).toBeGreaterThan(0)
      expect(addedMutations.every((record) => record.target === added)).toBe(
        true,
      )
      expect(
        new Set(addedMutations.map((record) => record.attributeName)),
      ).toEqual(new Set(['id', 'tabindex']))

      // A heading DOM element recreated under the same key keeps its id.
      let headingKey: NodeKey | undefined
      await act(async () =>
        editor.update(
          () => {
            const first = $getRoot().getChildren().find($isHeadingNode)!
            headingKey = first.getKey()
            first.setTag('h3')
          },
          { discrete: true },
        ),
      )
      const replaced = editor.getElementByKey(headingKey!) as HTMLElement
      expect(replaced.tagName).toBe('H3')
      expect(replaced).not.toBe(firstHeading)
      expect(replaced.id).toBe(firstId)
      expect(replaced.tabIndex).toBe(-1)
      expect(traversals()).toBe(5)
      expect(
        [...sidebar.querySelectorAll('a')].some(
          (link) => link.hash === `#${firstId}`,
        ),
      ).toBe(true)

      // Detaching and reattaching the same root restores heading ids.
      const rootElement = editor.getRootElement()!
      await act(async () => {
        editor.setRootElement(null)
        editor.setRootElement(rootElement)
      })
      const reattached = [
        ...host.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5,h6'),
      ].filter((heading) => heading.id)
      const currentLinks = [...sidebar.querySelectorAll('a')]
      expect(reattached.map((heading) => heading.id)).toEqual(
        currentLinks.map((link) => link.hash.slice(1)),
      )
      expect(reattached.every((heading) => heading.tabIndex === -1)).toBe(true)

      const remote = createEditor({ nodes: [HeadingNode] })
      remote.update(
        () => {
          $getRoot()
            .clear()
            .append(
              $createHeadingNode('h1').append($createTextNode('Remote one')),
              $createHeadingNode('h2').append($createTextNode('Dup')),
              $createHeadingNode('h2').append($createTextNode('Dup')),
            )
        },
        { discrete: true },
      )
      readSpy.mockClear()
      await act(async () => {
        editor.setEditorState(
          editor.parseEditorState(JSON.stringify(remote.getEditorState())),
        )
      })
      expect(traversals()).toBe(1)
      const remoteLinks = [...sidebar.querySelectorAll('a')]
      expect(remoteLinks.map((link) => link.textContent)).toEqual([
        'Remote one',
        'Dup',
        'Dup',
      ])
      expect(new Set(remoteLinks.map((link) => link.hash)).size).toBe(3)
      const remoteHeadings = [...host.querySelectorAll('h1,h2,h3,h4,h5,h6')]
      expect(remoteHeadings.map((heading) => heading.id)).toEqual(
        remoteLinks.map((link) => link.hash.slice(1)),
      )
    } finally {
      observer?.disconnect()
      readSpy.mockRestore()
      await act(async () => root.unmount())
      window.history.replaceState(null, '', window.location.pathname)
      host.remove()
      sidebar.remove()
    }
  })

  it('keeps duplicate ids, hierarchy and page numbers accurate across edits and remote states', () => {
    const editor = createEditor({
      nodes: [HeadingNode, PageNode, PageContentNode],
    })
    editor.update(
      () => {
        $setPageSetup({ ...DEFAULT_PAGE_SETUP, mode: 'paper' })
        const first = $createPageNode()
        first
          .getContentNode()
          .append(
            $createHeadingNode('h1').append($createTextNode('Alpha')),
            $createHeadingNode('h2').append($createTextNode('Dup')),
          )
        const second = $createPageNode()
        second
          .getContentNode()
          .append(
            $createHeadingNode('h2').append($createTextNode('Dup')),
            $createHeadingNode('h3').append($createTextNode('Deep')),
          )
        $getRoot().clear().append(first, second)
      },
      { discrete: true },
    )

    const state = editor.getEditorState()
    expect(readOutline(state)).toBe(readOutline(state))
    const outline = readOutline(state)
    expect(
      outline.map(({ text, level, page }) => ({ text, level, page })),
    ).toEqual([
      { text: 'Alpha', level: 1, page: 1 },
      { text: 'Dup', level: 2, page: 1 },
      { text: 'Dup', level: 2, page: 2 },
      { text: 'Deep', level: 3, page: 2 },
    ])
    expect(new Set(outline.map(({ id }) => id)).size).toBe(outline.length)
    expect(nestOutline(outline)).toMatchObject([
      {
        text: 'Alpha',
        children: [
          { text: 'Dup', children: [] },
          { text: 'Dup', children: [{ text: 'Deep', children: [] }] },
        ],
      },
    ])

    editor.update(
      () => {
        const page = $getRoot().getChildren().filter($isPageNode).at(-1)!
        const deep = page
          .getContentNode()
          .getChildren()
          .filter($isHeadingNode)
          .at(-1)!
        deep.clear().append($createTextNode('Deeper'))
      },
      { discrete: true },
    )
    const edited = readOutline(editor.getEditorState())
    expect(edited.map(({ text, page }) => ({ text, page }))).toEqual([
      { text: 'Alpha', page: 1 },
      { text: 'Dup', page: 1 },
      { text: 'Dup', page: 2 },
      { text: 'Deeper', page: 2 },
    ])
    expect(edited[3].id).not.toBe(outline[3].id)

    const remote = createEditor({
      nodes: [HeadingNode, PageNode, PageContentNode],
    })
    remote.update(
      () => {
        $setPageSetup({ ...DEFAULT_PAGE_SETUP, mode: 'paper' })
        const page = $createPageNode()
        page
          .getContentNode()
          .append(
            $createHeadingNode('h2').append($createTextNode('Dup')),
            $createHeadingNode('h1').append($createTextNode('Remote')),
            $createHeadingNode('h2').append($createTextNode('Dup')),
          )
        $getRoot().clear().append(page)
      },
      { discrete: true },
    )
    editor.setEditorState(
      editor.parseEditorState(JSON.stringify(remote.getEditorState())),
    )
    const remoteOutline = readOutline(editor.getEditorState())
    expect(
      remoteOutline.map(({ text, level, page }) => ({ text, level, page })),
    ).toEqual([
      { text: 'Dup', level: 2, page: 1 },
      { text: 'Remote', level: 1, page: 1 },
      { text: 'Dup', level: 2, page: 1 },
    ])
    expect(new Set(remoteOutline.map(({ id }) => id)).size).toBe(3)
    expect(nestOutline(remoteOutline)).toMatchObject([
      { text: 'Dup', children: [] },
      { text: 'Remote', children: [{ text: 'Dup', children: [] }] },
    ])
  })

  it('persists heading ids from heading changes and keeps them through deletion', () => {
    const editor = buildEditorFromExtensions(testExtension)
    try {
      editor.update(
        () => {
          $getRoot()
            .clear()
            .append(
              $createHeadingNode('h2').append($createTextNode('Dup')),
              $createHeadingNode('h2').append($createTextNode('Dup')),
              $createParagraphNode().append($createTextNode('Body')),
            )
        },
        { discrete: true },
      )

      const persisted = () => JSON.stringify(editor.getEditorState())
      const before = readOutline(editor.getEditorState()).map(({ id }) => id)
      expect(new Set(before).size).toBe(2)
      for (const id of before) expect(persisted()).toContain(id)

      // Deleting one duplicate leaves the surviving heading's id alone, so a
      // non-heading edit is all the following update needs to stay consistent.
      editor.update(
        () => {
          $getRoot().getChildren().filter($isHeadingNode)[0].remove()
          $getRoot().append(
            $createParagraphNode().append($createTextNode('More')),
          )
        },
        { discrete: true },
      )

      expect(readOutline(editor.getEditorState()).map(({ id }) => id)).toEqual([
        before[1],
      ])
      expect(persisted()).toContain(before[1])
    } finally {
      editor.dispose()
    }
  })
})
