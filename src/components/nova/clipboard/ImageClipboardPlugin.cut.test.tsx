import { act, createRef } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { LexicalComposer } from '@lexical/react/LexicalComposer'
import { EditorRefPlugin } from '@lexical/react/LexicalEditorRefPlugin'
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $selectAll,
  COPY_COMMAND,
  CUT_COMMAND,
  PASTE_COMMAND,
} from 'lexical'
import type { LexicalEditor } from 'lexical'
import { Doc } from 'yjs'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Mock } from 'vitest'
import { toast } from 'sonner'
import { ImageNode, $createImageNode } from '../nodes/ImageNode'
import { ImageClipboardPlugin } from './ImageClipboardPlugin'
import { DocumentMediaContext } from '../media/document-media-context'
import type { DocumentMediaSession } from '../media/document-media-context'
import { assetId, openAssetRepository } from '#/lib/documents/assets'
import type { AssetId, AssetRepository } from '#/lib/documents/assets'
import { attachDocumentAssets } from '#/lib/documents/working'
import {
  createDocumentAssetResolver,
  insertDocumentAssets,
} from '#/lib/documents/asset-session'

vi.mock('sonner', () => ({ toast: { error: vi.fn(), info: vi.fn() } }))
vi.mock('../nodes/ImageBlock', () => ({ ImageBlock: () => null }))
vi.mock('../images/ingestion', () => ({
  prepareImage: async (blob: Blob) => ({ blob, width: 20, height: 10 }),
}))

const toastError = toast.error as Mock
const toastInfo = toast.info as Mock

class TestClipboardItem {
  constructor(readonly data: Record<string, Blob | Promise<Blob>>) {}
}

class TestClipboardEvent extends Event {
  readonly clipboardData: {
    files: File[]
    setData: (type: string, value: string) => void
    getData: (type: string) => string
  }
  constructor(type: string, data: Record<string, string> = {}) {
    super(type, { cancelable: true })
    const store = new Map(Object.entries(data))
    this.clipboardData = {
      files: [],
      setData: (mime, value) => void store.set(mime, value),
      getData: (mime) => store.get(mime) ?? '',
    }
  }
}

function asClipboardEvent(event: TestClipboardEvent): ClipboardEvent {
  return event as unknown as ClipboardEvent
}

interface Harness {
  editor: LexicalEditor
  repository: AssetRepository
  asset: { id: AssetId; blob: Blob }
  missingAsset?: { id: AssetId; blob: Blob }
  flush: Mock
  requestSave: Mock
  cleanup: () => Promise<void>
}

async function createHarness(
  options: {
    storeBytes?: boolean
    missingSecondImage?: boolean
  } = {},
): Promise<Harness> {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  vi.stubGlobal('indexedDB', new IDBFactory())
  const doc = new Doc()
  const repository = openAssetRepository(crypto.randomUUID())
  const detach = attachDocumentAssets(doc, repository)
  const blob = new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], {
    type: 'image/png',
  })
  const id = await assetId(await blob.arrayBuffer())
  const missingBlob = new Blob(
    [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1])],
    { type: 'image/png' },
  )
  const missingId = await assetId(await missingBlob.arrayBuffer())
  if (options.storeBytes !== false) {
    await repository.put(blob)
    // fake-indexeddb structured-clones jsdom blobs into plain objects, so the
    // resolver reads the in-memory bytes instead of the stored record.
    vi.spyOn(repository, 'get').mockImplementation(async (asset) =>
      asset === id ? blob : undefined,
    )
  }
  const signal = new AbortController().signal
  const flush = vi.fn(async () => {})
  const requestSave = vi.fn()
  const resolver = createDocumentAssetResolver({ repository })
  const media: DocumentMediaSession = {
    resolver,
    doc,
    documentId: repository.documentId,
    signal,
    canEdit: () => true,
    isAlive: () => true,
    flush,
    requestSave,
    insert: (blobs, insert) =>
      insertDocumentAssets({
        doc,
        blobs,
        insert,
        canEdit: () => true,
        flush,
        requestSave,
      }),
  }
  const container = document.createElement('div')
  const root: Root = createRoot(container)
  const editorRef = createRef<LexicalEditor>()
  await act(async () => {
    root.render(
      <DocumentMediaContext value={media}>
        <LexicalComposer
          initialConfig={{
            namespace: 'cut-clipboard-test',
            nodes: [ImageNode],
            onError: (error) => {
              throw error
            },
          }}
        >
          <EditorRefPlugin editorRef={editorRef} />
          <ImageClipboardPlugin />
        </LexicalComposer>
      </DocumentMediaContext>,
    )
  })
  const editor = editorRef.current!
  await act(async () => {
    editor.update(
      () => {
        $getRoot().append(
          $createParagraphNode().append($createTextNode('Before')),
          $createImageNode(
            { assetId: id, intrinsicWidth: 20, intrinsicHeight: 10 },
            'Alt text',
          ),
          $createParagraphNode().append($createTextNode('After')),
        )
        if (options.missingSecondImage)
          $getRoot().append(
            $createImageNode(
              { assetId: missingId, intrinsicWidth: 20, intrinsicHeight: 10 },
              'Missing alt',
            ),
          )
        $selectAll()
      },
      { discrete: true },
    )
  })
  const cleanup = async () => {
    resolver.close()
    await act(() => root.unmount())
    detach()
    repository.close()
    doc.destroy()
  }
  return {
    editor,
    repository,
    asset: { id, blob },
    missingAsset: options.missingSecondImage
      ? { id: missingId, blob: missingBlob }
      : undefined,
    flush,
    requestSave,
    cleanup,
  }
}

function stubRichClipboard(
  write: (items: TestClipboardItem[]) => Promise<void>,
) {
  vi.stubGlobal('ClipboardItem', TestClipboardItem)
  vi.stubGlobal('navigator', { clipboard: { write } })
}

function trackPinRelease(h: Harness) {
  const release = vi.fn()
  const originalPin = h.repository.pin.bind(h.repository)
  vi.spyOn(h.repository, 'pin').mockImplementation((ids) => {
    const held = originalPin(ids)
    return {
      release: () => {
        release()
        held.release()
      },
    }
  })
  return release
}

async function captureWritten(items: TestClipboardItem[]) {
  const written: Record<string, Blob> = {}
  for (const [type, value] of Object.entries(items[0].data))
    written[type] = await value
  return written
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('ClipboardEvent', TestClipboardEvent)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

it('keeps the original selection and reports once when cut has no rich clipboard', async () => {
  const h = await createHarness()
  try {
    vi.stubGlobal('ClipboardItem', undefined)
    vi.stubGlobal('navigator', { clipboard: {} })
    const before = h.editor.getEditorState().toJSON()
    const event = new TestClipboardEvent('cut')
    await act(async () => {
      h.editor.dispatchCommand(CUT_COMMAND, asClipboardEvent(event))
    })
    expect(h.editor.getEditorState().toJSON()).toEqual(before)
    expect(event.defaultPrevented).toBe(true)
    expect(event.clipboardData.getData('text/plain')).toBe('')
    expect(event.clipboardData.getData('text/html')).toBe('')
    expect(toastError).toHaveBeenCalledTimes(1)
    expect(String(toastError.mock.calls[0][0])).toContain('selection was kept')
    expect(toastInfo).not.toHaveBeenCalled()
    expect(h.requestSave).not.toHaveBeenCalled()
  } finally {
    await h.cleanup()
  }
})

it('keeps the original selection and reports once when asset pinning throws during cut', async () => {
  const h = await createHarness()
  try {
    stubRichClipboard(vi.fn(async () => {}))
    vi.spyOn(h.repository, 'pin').mockImplementation(() => {
      throw new Error('Pin unavailable')
    })
    const before = h.editor.getEditorState().toJSON()
    const event = new TestClipboardEvent('cut')
    await act(async () => {
      h.editor.dispatchCommand(CUT_COMMAND, asClipboardEvent(event))
    })
    expect(h.editor.getEditorState().toJSON()).toEqual(before)
    expect(event.defaultPrevented).toBe(true)
    expect(event.clipboardData.getData('text/plain')).toBe('')
    expect(toastError).toHaveBeenCalledTimes(1)
    expect(String(toastError.mock.calls[0][0])).toContain('Pin unavailable')
    expect(String(toastError.mock.calls[0][0])).toContain('selection was kept')
    expect(h.requestSave).not.toHaveBeenCalled()
  } finally {
    await h.cleanup()
  }
})

it('keeps the original selection and reports once when image asset bytes are missing during cut', async () => {
  const h = await createHarness({ storeBytes: false })
  try {
    const write = vi.fn(async () => {})
    stubRichClipboard(write)
    const before = h.editor.getEditorState().toJSON()
    await act(async () => {
      h.editor.dispatchCommand(
        CUT_COMMAND,
        asClipboardEvent(new TestClipboardEvent('cut')),
      )
      await vi.waitFor(() => expect(toastError).toHaveBeenCalledTimes(1), {
        timeout: 3000,
        interval: 10,
      })
    })
    expect(h.editor.getEditorState().toJSON()).toEqual(before)
    expect(write).toHaveBeenCalledOnce()
    expect(String(toastError.mock.calls[0][0])).toContain('selection was kept')
    expect(String(toastError.mock.calls[0][0])).toContain(
      'Some images are unavailable',
    )
    expect(toastInfo).not.toHaveBeenCalled()
    expect(h.requestSave).not.toHaveBeenCalled()
  } finally {
    await h.cleanup()
  }
})

it('keeps the original selection, reports once, and releases the pin when clipboard.write rejects during cut', async () => {
  const h = await createHarness()
  try {
    const release = trackPinRelease(h)
    stubRichClipboard(
      vi.fn(async () => {
        throw new Error('Clipboard write denied')
      }),
    )
    const before = h.editor.getEditorState().toJSON()
    await act(async () => {
      h.editor.dispatchCommand(
        CUT_COMMAND,
        asClipboardEvent(new TestClipboardEvent('cut')),
      )
      await vi.waitFor(() => expect(release).toHaveBeenCalledOnce(), {
        timeout: 3000,
        interval: 10,
      })
    })
    expect(h.editor.getEditorState().toJSON()).toEqual(before)
    expect(toastError).toHaveBeenCalledTimes(1)
    expect(String(toastError.mock.calls[0][0])).toContain(
      'Clipboard write denied',
    )
    expect(String(toastError.mock.calls[0][0])).toContain('selection was kept')
    expect(release).toHaveBeenCalledOnce()
    expect(h.requestSave).not.toHaveBeenCalled()
  } finally {
    await h.cleanup()
  }
})

it('abandons a pending cut when the editor state changes before the write settles', async () => {
  const h = await createHarness()
  try {
    let publish!: () => void
    const gate = new Promise<void>((resolve) => {
      publish = resolve
    })
    const write = vi.fn(async (items: TestClipboardItem[]) => {
      await captureWritten(items)
      await gate
    })
    stubRichClipboard(write)
    const release = trackPinRelease(h)
    const before = h.editor.getEditorState().toJSON()
    await act(async () => {
      h.editor.dispatchCommand(
        CUT_COMMAND,
        asClipboardEvent(new TestClipboardEvent('cut')),
      )
    })
    await act(async () => {
      h.editor.update(() => $getRoot().selectStart(), { discrete: true })
    })
    await act(async () => {
      publish()
      await vi.waitFor(() => expect(release).toHaveBeenCalledOnce(), {
        timeout: 3000,
        interval: 10,
      })
    })
    expect(write).toHaveBeenCalledOnce()
    expect(h.editor.getEditorState().toJSON()).toEqual(before)
    expect(JSON.stringify(h.editor.getEditorState().toJSON())).toContain(
      '"type":"image"',
    )
    expect(toastError).not.toHaveBeenCalled()
    expect(h.requestSave).not.toHaveBeenCalled()
  } finally {
    await h.cleanup()
  }
})

it('keeps the original selection when only some image bytes are missing during cut', async () => {
  const h = await createHarness({ missingSecondImage: true })
  try {
    const write = vi.fn(async () => {})
    stubRichClipboard(write)
    expect(h.missingAsset).toBeDefined()
    const before = h.editor.getEditorState().toJSON()
    await act(async () => {
      h.editor.dispatchCommand(
        CUT_COMMAND,
        asClipboardEvent(new TestClipboardEvent('cut')),
      )
      await vi.waitFor(() => expect(toastError).toHaveBeenCalledTimes(1), {
        timeout: 3000,
        interval: 10,
      })
    })
    expect(h.editor.getEditorState().toJSON()).toEqual(before)
    expect(write).toHaveBeenCalledOnce()
    expect(String(toastError.mock.calls[0][0])).toContain('selection was kept')
    expect(String(toastError.mock.calls[0][0])).toContain(
      'Some images are unavailable',
    )
    expect(toastInfo).not.toHaveBeenCalled()
    expect(h.requestSave).not.toHaveBeenCalled()
  } finally {
    await h.cleanup()
  }
})

it('copies with a placeholder for a missing image and informs once without deleting the selection', async () => {
  const h = await createHarness({ missingSecondImage: true })
  try {
    let written: Record<string, Blob> = {}
    stubRichClipboard(async (items) => {
      written = await captureWritten(items)
    })
    const before = h.editor.getEditorState().toJSON()
    await act(async () => {
      h.editor.dispatchCommand(
        COPY_COMMAND,
        asClipboardEvent(new TestClipboardEvent('copy')),
      )
      await vi.waitFor(() => expect(toastInfo).toHaveBeenCalledOnce(), {
        timeout: 3000,
        interval: 10,
      })
    })
    expect(h.editor.getEditorState().toJSON()).toEqual(before)
    expect(toastError).not.toHaveBeenCalled()
    const html = await written['text/html'].text()
    expect(html).toContain('data:image/png;base64,')
    expect(html).toContain('[Image: Missing alt]')
    expect(h.requestSave).not.toHaveBeenCalled()
  } finally {
    await h.cleanup()
  }
})

it('removes the original only after a complete cut and pastes portably into another document after the source closes', async () => {
  const source = await createHarness()
  const written: Record<string, Blob> = {}
  stubRichClipboard(async (items) => {
    Object.assign(written, await captureWritten(items))
  })
  let html = ''
  try {
    await act(async () => {
      source.editor.dispatchCommand(
        CUT_COMMAND,
        asClipboardEvent(new TestClipboardEvent('cut')),
      )
      await vi.waitFor(
        () => expect(source.requestSave).toHaveBeenCalledOnce(),
        {
          timeout: 3000,
          interval: 10,
        },
      )
    })
    expect(toastError).not.toHaveBeenCalled()
    expect(
      source.editor.getEditorState().read(() => $getRoot().getTextContent()),
    ).toBe('')
    expect(
      JSON.stringify(source.editor.getEditorState().toJSON()),
    ).not.toContain('"type":"image"')
    html = await written['text/html'].text()
    expect(html).toContain('data-concept-fragment')
    expect(html).toContain('data:image/png;base64,')
  } finally {
    await source.cleanup()
  }

  const destination = await createHarness({ storeBytes: false })
  try {
    const storedIds = async () =>
      (await destination.repository.list()).map((descriptor) => descriptor.id)
    expect(await storedIds()).not.toContain(source.asset.id)
    await act(async () => {
      destination.editor.dispatchCommand(
        PASTE_COMMAND,
        asClipboardEvent(
          new TestClipboardEvent('paste', { 'text/html': html }),
        ),
      )
      await vi.waitFor(
        () => expect(destination.requestSave).toHaveBeenCalledOnce(),
        { timeout: 3000, interval: 10 },
      )
    })
    expect(toastError).not.toHaveBeenCalled()
    const children = destination.editor.getEditorState().toJSON().root.children
    const image = children.find((node) => node.type === 'image')
    expect(image).toMatchObject({
      type: 'image',
      source: { assetId: source.asset.id },
      altText: 'Alt text',
    })
    expect(
      destination.editor
        .getEditorState()
        .read(() => $getRoot().getTextContent()),
    ).toContain('Before')
    expect(await storedIds()).toContain(source.asset.id)
  } finally {
    await destination.cleanup()
  }
})

it('still writes the text and HTML fallback for copy without deleting the selection', async () => {
  const h = await createHarness()
  try {
    vi.stubGlobal('ClipboardItem', undefined)
    vi.stubGlobal('navigator', { clipboard: {} })
    const before = h.editor.getEditorState().toJSON()
    const event = new TestClipboardEvent('copy')
    await act(async () => {
      h.editor.dispatchCommand(COPY_COMMAND, asClipboardEvent(event))
    })
    expect(h.editor.getEditorState().toJSON()).toEqual(before)
    expect(event.defaultPrevented).toBe(true)
    expect(event.clipboardData.getData('text/plain')).toContain('Before')
    expect(event.clipboardData.getData('text/html')).toContain(
      'data-concept-image-asset-id',
    )
    expect(toastError).toHaveBeenCalledTimes(1)
    expect(String(toastError.mock.calls[0][0])).toContain(
      'cannot copy embedded images',
    )
    expect(toastInfo).not.toHaveBeenCalled()
    expect(h.requestSave).not.toHaveBeenCalled()
  } finally {
    await h.cleanup()
  }
})
