import { waitForAct } from '#/test/wait-for-act'
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { act, createRef, memo } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  UNDO_COMMAND,
} from 'lexical'
import type { LexicalEditor } from 'lexical'
import type { Root } from 'react-dom/client'
import type { Doc } from 'yjs'
import { LexicalComposer } from '@lexical/react/LexicalComposer'
import { ContentEditable } from '@lexical/react/LexicalContentEditable'
import { EditorRefPlugin } from '@lexical/react/LexicalEditorRefPlugin'
import type { ComponentProps } from 'react'
import type { Nova } from '#/components/nova/Nova'
import { toast } from 'sonner'
import { localDocumentStorage } from '#/lib/documents/storage'
import { documentStorage } from '#/lib/documents/document-storage'
import {
  importConcept,
  parseConcept,
  serializeConcept,
} from '#/lib/documents/concept-file'
import { useDocumentMedia } from '#/components/nova/media/document-media-context'
import { DocumentEditor } from './DocumentEditor'
import { DocumentSaveStatus } from './status/DocumentSaveStatus'
import { DocumentWorkspaceContext } from './document-workspace-store'

vi.mock('#/components/nova/Nova', () => ({
  Nova: ({ collaboration, editorRef }: ComponentProps<typeof Nova>) => (
    <LexicalComposer
      initialConfig={{
        namespace: 'reopen-test',
        editorState: null,
        onError: (error) => {
          throw error
        },
      }}
    >
      <ContentEditable aria-label="Document content" />
      <MediaProbe />
      {editorRef && <EditorRefPlugin editorRef={editorRef} />}
      {collaboration}
    </LexicalComposer>
  ),
}))

const MediaProbe = memo(function AssetResolverProbe() {
  const media = useDocumentMedia()
  return <span data-media-resolver={Boolean(media?.resolver)} />
})

let root: Root
let container: HTMLDivElement
const editorRef = createRef<LexicalEditor>()
const documentRef = createRef<Doc>()

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory())
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function open(id: string, expected = '') {
  await act(async () =>
    root.render(
      <DocumentEditor
        key={id}
        id={id}
        documentRef={documentRef}
        editorRef={editorRef}
        pageSetupOpen={false}
        onPageSetupOpenChange={() => {}}
      />,
    ),
  )
  await waitForAct(async () => {
    expect(documentRef.current).not.toBeNull()
    expect(
      editorRef.current
        ?.getEditorState()
        .read(() => $getRoot().getTextContent()),
    ).toBe(expected)
    expect(container.querySelector('[role="status"]')).toBeNull()
  })
}

it.each(['saved', 'imported'] as const)(
  'restores %s content through the real collaboration binding',
  async (kind) => {
    const original = await localDocumentStorage.create()
    await open(original.id)
    const text = 'Persisted text — café 🌎'
    await act(async () => {
      editorRef.current?.update(
        () => {
          $getRoot()
            .clear()
            .append($createParagraphNode().append($createTextNode(text)))
        },
        { discrete: true },
      )
    })
    const file = parseConcept(
      serializeConcept('Imported document', documentRef.current!),
    )
    await act(async () => root.render(null))
    documentRef.current = null
    const id =
      kind === 'imported' ? (await importConcept(file)).id : original.id
    await open(id, text)
  },
)

it('replaces the loading state with an empty error state and toast when stored content cannot be opened', async () => {
  const toastError = vi.spyOn(toast, 'error').mockImplementation(() => '')
  await act(async () =>
    root.render(
      <DocumentEditor
        id="missing"
        documentRef={documentRef}
        editorRef={editorRef}
        pageSetupOpen={false}
        onPageSetupOpenChange={() => {}}
      />,
    ),
  )
  await waitForAct(async () => {
    expect(
      container.querySelector('[data-slot="empty"]')?.textContent,
    ).toContain('Could not open this document')
    expect(toastError).toHaveBeenCalledWith(
      expect.stringContaining('Could not open this document.'),
      { id: 'document-open:missing' },
    )
    expect(container.querySelector('[role="status"]')).toBeNull()
  })
})

it('renders a Connect Google Drive action when a Google Drive document fails while disconnected', async () => {
  vi.spyOn(toast, 'error').mockImplementation(() => '')
  const onConnectDrive = vi.fn()
  await act(async () =>
    root.render(
      <DocumentEditor
        id="Gmissing"
        documentRef={documentRef}
        editorRef={editorRef}
        pageSetupOpen={false}
        onPageSetupOpenChange={() => {}}
        onConnectDrive={onConnectDrive}
      />,
    ),
  )
  await waitForAct(async () => {
    expect(
      container.querySelector('[data-slot="empty"]')?.textContent,
    ).toContain('Could not open this document')
  })
  const button = Array.from(container.querySelectorAll('button')).find((el) =>
    el.textContent.includes('Connect Google Drive'),
  )
  expect(button).toBeDefined()
  await act(async () => {
    button?.click()
  })
  expect(onConnectDrive).toHaveBeenCalledOnce()

  await act(async () =>
    root.render(
      <DocumentSaveStatus
        status={{ phase: 'error', error: 'Drive sync failed' }}
        provider="google-drive"
      />,
    ),
  )
  const statusTrigger = container.querySelector<HTMLButtonElement>(
    'button[aria-label="Could not save to Drive"]',
  )
  expect(statusTrigger).not.toBeNull()
  await act(async () => {
    statusTrigger?.click()
  })
  const errorText = Array.from(document.body.querySelectorAll('p')).find(
    (el) => el.textContent === 'Drive sync failed',
  )
  expect(errorText).toBeDefined()
  expect(errorText?.getAttribute('role')).toBeNull()
  expect(errorText?.className).toContain('text-muted-foreground')
  expect(errorText?.className).not.toContain('text-destructive')
})

it('renders an Open the Google Drive file picker action when a Google Drive document fails while connected', async () => {
  vi.spyOn(toast, 'error').mockImplementation(() => '')
  const openGoogleDrivePicker = vi.fn()
  const mockWorkspace = {
    driveConnected: true,
    openGoogleDrivePicker,
    driveLoading: false,
    pickerLoading: false,
  } as unknown as React.ContextType<typeof DocumentWorkspaceContext>

  await act(async () =>
    root.render(
      <DocumentWorkspaceContext.Provider value={mockWorkspace}>
        <DocumentEditor
          id="Gmissing"
          documentRef={documentRef}
          editorRef={editorRef}
          pageSetupOpen={false}
          onPageSetupOpenChange={() => {}}
        />
      </DocumentWorkspaceContext.Provider>,
    ),
  )

  await waitForAct(async () => {
    expect(
      container.querySelector('[data-slot="empty"]')?.textContent,
    ).toContain('Could not open this document')
  })

  const button = Array.from(container.querySelectorAll('button')).find((el) =>
    el.textContent.includes('Open the Google Drive file picker'),
  )
  expect(button).toBeDefined()
  await act(async () => {
    button?.click()
  })
  expect(openGoogleDrivePicker).toHaveBeenCalledOnce()
})

it('restarts the collaboration binding and clears an earlier open error when the document changes', async () => {
  vi.spyOn(toast, 'error').mockImplementation(() => '')
  const renderEditor = (id: string) => (
    <DocumentEditor
      id={id}
      documentRef={documentRef}
      editorRef={editorRef}
      pageSetupOpen={false}
      onPageSetupOpenChange={() => {}}
    />
  )
  await act(async () => root.render(renderEditor('missing')))
  await waitForAct(() => {
    expect(container.textContent).toContain('Could not open this document')
  })
  const saved = await localDocumentStorage.create()
  await act(async () => root.render(renderEditor(saved.id)))
  await waitForAct(async () => {
    expect(documentRef.current).not.toBeNull()
    expect(container.textContent).not.toContain('Could not open this document')
    expect(container.querySelector('[role="status"]')).toBeNull()
    expect(editorRef.current?.getRootElement()).not.toBeNull()
  })
})

it('recovers a failed Drive session when its connection changes without changing the document id', async () => {
  vi.spyOn(toast, 'error').mockImplementation(() => '')
  const saved = await localDocumentStorage.create()
  const storageOpen = vi.spyOn(documentStorage, 'open')
  storageOpen.mockImplementationOnce(() => ({
    whenSynced: Promise.reject(new Error('Connection required')),
    destroy: async () => {},
  }))
  storageOpen.mockImplementation((_id, doc) =>
    localDocumentStorage.open(saved.id, doc),
  )
  const renderEditor = (connected: boolean) => (
    <DocumentWorkspaceContext.Provider
      value={
        { driveConnected: connected } as React.ContextType<
          typeof DocumentWorkspaceContext
        >
      }
    >
      <DocumentEditor
        id="Gsame"
        documentRef={documentRef}
        editorRef={editorRef}
        pageSetupOpen={false}
        onPageSetupOpenChange={() => {}}
      />
    </DocumentWorkspaceContext.Provider>
  )
  await act(async () => root.render(renderEditor(false)))
  await waitForAct(() =>
    expect(container.textContent).toContain('Connection required'),
  )
  await act(async () => root.render(renderEditor(true)))
  await waitForAct(async () => {
    expect(documentRef.current).not.toBeNull()
    expect(container.textContent).not.toContain('Connection required')
    expect(container.querySelector('[role="status"]')).toBeNull()
  })
  expect(storageOpen).toHaveBeenCalledTimes(2)
})

it('keeps a local document session across Drive connection changes', async () => {
  const saved = await localDocumentStorage.create()
  const storageOpen = vi.spyOn(localDocumentStorage, 'open')
  const renderEditor = (connected: boolean) => (
    <DocumentWorkspaceContext.Provider
      value={
        { driveConnected: connected } as React.ContextType<
          typeof DocumentWorkspaceContext
        >
      }
    >
      <DocumentEditor
        id={saved.id}
        documentRef={documentRef}
        editorRef={editorRef}
        pageSetupOpen={false}
        onPageSetupOpenChange={() => {}}
      />
    </DocumentWorkspaceContext.Provider>
  )
  await act(async () => root.render(renderEditor(false)))
  await waitForAct(async () => {
    expect(documentRef.current).not.toBeNull()
    expect(editorRef.current).not.toBeNull()
    expect(container.querySelector('[role="status"]')).toBeNull()
  })
  const editor = editorRef.current!
  const doc = documentRef.current!
  const readText = () =>
    editor.getEditorState().read(() => $getRoot().getTextContent())
  const readSelection = () =>
    editor.getEditorState().read(() => {
      const selection = $getSelection()
      return $isRangeSelection(selection)
        ? { anchor: selection.anchor.offset, focus: selection.focus.offset }
        : null
    })
  const textBefore = readText()
  await act(async () => {
    editor.update(
      () => {
        $getRoot()
          .clear()
          .append($createParagraphNode().append($createTextNode('hello')))
        $getRoot().selectEnd()
      },
      { discrete: true },
    )
  })
  await waitForAct(async () => {
    expect(readText()).toBe('hello')
  })
  const selectionBefore = readSelection()
  expect(selectionBefore).not.toBeNull()
  await act(async () => root.render(renderEditor(true)))
  await act(async () => root.render(renderEditor(false)))
  await waitForAct(async () => {
    expect(readText()).toBe('hello')
  })
  expect(storageOpen).toHaveBeenCalledTimes(1)
  expect(editorRef.current).toBe(editor)
  expect(documentRef.current).toBe(doc)
  expect(readSelection()).toEqual(selectionBefore)
  await act(async () => {
    editor.dispatchCommand(UNDO_COMMAND, undefined)
  })
  await waitForAct(async () => {
    expect(readText()).toBe(textBefore)
  })
})

it('publishes the ready asset resolver to memoized media views on initial load and reopen', async () => {
  const saved = await localDocumentStorage.create()
  await open(saved.id)
  expect(
    container
      .querySelector('[data-media-resolver]')
      ?.getAttribute('data-media-resolver'),
  ).toBe('true')
  await act(async () => root.render(null))
  documentRef.current = null
  await open(saved.id)
  expect(
    container
      .querySelector('[data-media-resolver]')
      ?.getAttribute('data-media-resolver'),
  ).toBe('true')
})
