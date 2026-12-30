import { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { Doc } from 'yjs'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { DocumentInfo } from '#/lib/documents/storage'
import type * as ConceptFileModule from '#/lib/documents/concept-file'
import { waitForAct } from '#/test/wait-for-act'
import {
  DocumentWorkspaceProvider,
  useDocumentWorkspace,
} from './document-workspace-context'
import type { DocumentWorkspaceState } from './document-workspace-context'

const mocks = vi.hoisted(() => ({
  configured: true,
  connected: true,
  listeners: new Set<() => void>(),
  refresh: vi.fn<() => Promise<Set<string>>>(),
  prepareAuth: vi.fn(async () => {}),
  disconnect: vi.fn(async () => {}),
  navigate: vi.fn(async () => {}),
  deleteLocal: vi.fn<(id: string) => Promise<void>>(async () => {}),
  openPicker: vi.fn(),
  storageGet: vi.fn(async (_id?: string) => undefined),
  setOffline: vi.fn<(id: string, value: boolean) => Promise<void>>(
    async () => {},
  ),
  download: vi.fn<(name: string, doc: Doc) => Promise<void>>(async () => {}),
  documents: [] as DocumentInfo[],
  document: undefined as DocumentInfo | undefined,
  status: { phase: 'local' as const },
  saveToDriveProps: undefined as
    { onSaved: (info: DocumentInfo) => void } | undefined,
  storageDialogProps: undefined as { mode: string } | undefined,
}))

vi.mock('@tanstack/react-router', () => ({ useNavigate: () => mocks.navigate }))
vi.mock('#/hooks/use-documents', () => ({
  useDocuments: () => ({
    documents: mocks.documents,
    document: mocks.document,
    error: '',
  }),
}))
vi.mock('#/lib/documents/drive/auth', () => ({
  connectGoogleDrive: vi.fn(),
  getGoogleDriveToken: vi.fn(),
  prepareGoogleDriveAuth: () => mocks.prepareAuth(),
  disconnectGoogleDrive: () => mocks.disconnect(),
  isGoogleDriveConnected: () => mocks.connected,
  isGoogleDriveConfigured: () => mocks.configured,
  subscribeGoogleDriveAuth: (listener: () => void) => {
    mocks.listeners.add(listener)
    return () => {
      mocks.listeners.delete(listener)
    }
  },
}))
vi.mock('#/lib/documents/drive/picker', () => ({
  openGooglePicker: (options?: { fileId: string }) => mocks.openPicker(options),
}))
vi.mock('#/lib/documents/drive/api', () => ({
  driveFileUrl: (id: string) => `https://drive.google.com/file/d/${id}/view`,
}))
vi.mock('#/lib/documents/document-storage', () => ({
  refreshDriveDocuments: () => mocks.refresh(),
  documentStorage: {
    get: (id: string) => mocks.storageGet(id),
  },
  setDocumentOfflineAvailable: (id: string, value: boolean) =>
    mocks.setOffline(id, value),
}))
vi.mock('#/lib/documents/storage', () => ({
  localDocumentStorage: {
    delete: (id: string) => mocks.deleteLocal(id),
  },
}))
vi.mock('#/lib/documents/sync', () => ({
  documentSessions: new Map(),
  getSaveStatus: () => mocks.status,
  subscribeSaveStatus: () => () => {},
}))
vi.mock('#/lib/documents/concept-file', async (importOriginal) => {
  const actual = await importOriginal<typeof ConceptFileModule>()
  return {
    ...actual,
    downloadConcept: (name: string, doc: Doc) => mocks.download(name, doc),
  }
})
vi.mock('./dialogs/SaveToDriveDialog', async () => {
  const { createElement } = await import('react')
  return {
    SaveToDriveDialog: (props: { onSaved: (info: DocumentInfo) => void }) => {
      mocks.saveToDriveProps = props
      return createElement('div', { 'data-testid': 'save-to-drive-dialog' })
    },
  }
})
vi.mock('./dialogs/DocumentStorageDialog', async () => {
  const { createElement } = await import('react')
  return {
    DocumentStorageDialog: (props: { mode: string }) => {
      mocks.storageDialogProps = props
      return createElement('div', {
        'data-testid': 'storage-dialog',
        'data-mode': props.mode,
      })
    },
  }
})

let root: Root
let container: HTMLDivElement
let workspace: DocumentWorkspaceState

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  mocks.configured = true
  mocks.connected = true
  mocks.documents = [{ id: 'local-1', name: 'Local Doc', updatedAt: 1 }]
  mocks.document = mocks.documents[0]
  mocks.refresh.mockReset()
  mocks.refresh.mockResolvedValue(new Set())
  mocks.prepareAuth.mockClear()
  mocks.disconnect.mockReset()
  mocks.navigate.mockClear()
  mocks.deleteLocal.mockClear()
  mocks.openPicker.mockReset()
  mocks.storageGet.mockReset()
  mocks.storageGet.mockResolvedValue(undefined)
  mocks.setOffline.mockClear()
  mocks.setOffline.mockResolvedValue(undefined)
  mocks.download.mockClear()
  mocks.saveToDriveProps = undefined
  mocks.storageDialogProps = undefined
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(() => root.unmount())
  container.remove()
  vi.restoreAllMocks()
  expect(mocks.listeners.size).toBe(0)
})

async function render() {
  function Harness() {
    workspace = useDocumentWorkspace()
    return null
  }
  await act(async () => {
    root.render(
      <DocumentWorkspaceProvider id="local-1">
        <Harness />
      </DocumentWorkspaceProvider>,
    )
    await Promise.resolve()
  })
}

async function openShare() {
  await act(async () => {
    workspace.shareDocument()
  })
  await waitForAct(() => {
    expect(document.body.textContent).toContain('Sharing is unavailable')
  })
}

async function clickButton(label: string) {
  const button = Array.from(document.querySelectorAll('button')).find(
    (item) => item.textContent.trim() === label,
  )
  expect(button, `button "${label}"`).toBeDefined()
  await act(async () => {
    button?.click()
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

it('routes the local Share action to Save to Google Drive instead of a local copy dialog', async () => {
  await render()
  await act(async () => {
    workspace.documentRef.current = new Doc()
  })
  await openShare()
  await clickButton('Save to Google Drive')

  expect(workspace.saveToDriveOpen).toBe(true)
  await waitForAct(() => {
    expect(mocks.saveToDriveProps).toBeDefined()
    expect(
      document.querySelector('[data-testid="save-to-drive-dialog"]'),
    ).not.toBeNull()
  })
  expect(mocks.storageDialogProps).toBeUndefined()
  expect(document.querySelector('[data-testid="storage-dialog"]')).toBeNull()
  expect(mocks.download).not.toHaveBeenCalled()
  expect(document.body.textContent).not.toContain('Sharing is unavailable')
})

it('offers sharing for the newly saved Drive file after saving from the Share dialog', async () => {
  await render()
  await act(async () => {
    workspace.documentRef.current = new Doc()
  })
  await openShare()
  await clickButton('Save to Google Drive')
  await waitForAct(() => {
    expect(mocks.saveToDriveProps).toBeDefined()
  })

  await act(async () => {
    mocks.saveToDriveProps?.onSaved({
      id: 'Gnewfile',
      name: 'Local Doc',
      updatedAt: 2,
      drive: { fileId: 'newfile', offlineAvailable: false, dirty: false },
    })
    await Promise.resolve()
  })

  expect(mocks.navigate).toHaveBeenCalledWith({ to: '/', hash: 'Gnewfile' })
  expect(workspace.saveToDriveOpen).toBe(false)
  expect(workspace.shareOpen).toBe(true)
  expect(workspace.shareDriveFileId).toBe('newfile')
  await waitForAct(() => {
    expect(document.body.textContent).toContain('Share in Google Drive')
  })
  expect(document.querySelector('a')?.getAttribute('href')).toBe(
    'https://drive.google.com/file/d/newfile/view',
  )
})

it('does not open sharing after a regular Save to Drive', async () => {
  await render()
  await act(async () => {
    workspace.documentRef.current = new Doc()
  })
  await act(async () => {
    workspace.saveToDrive()
  })
  await waitForAct(() => {
    expect(mocks.saveToDriveProps).toBeDefined()
  })
  await act(async () => {
    mocks.saveToDriveProps?.onSaved({
      id: 'Gplain',
      name: 'Local Doc',
      updatedAt: 2,
      drive: { fileId: 'plain', offlineAvailable: false, dirty: false },
    })
    await Promise.resolve()
  })
  expect(mocks.navigate).toHaveBeenCalledWith({ to: '/', hash: 'Gplain' })
  expect(workspace.shareOpen).toBe(false)
  expect(workspace.shareDriveFileId).toBeUndefined()
  expect(document.body.textContent).not.toContain('Share in Google Drive')
})

it('offers a native download instead of a local duplicate when Drive is unavailable', async () => {
  mocks.configured = false
  await render()
  const doc = new Doc()
  await act(async () => {
    workspace.documentRef.current = doc
  })
  await openShare()
  await clickButton('Download a copy')

  await waitForAct(() => {
    expect(mocks.download).toHaveBeenCalledWith('Local Doc', doc)
  })
  expect(workspace.saveToDriveOpen).toBe(false)
  expect(mocks.saveToDriveProps).toBeUndefined()
  expect(mocks.storageDialogProps).toBeUndefined()
  expect(document.querySelector('[data-testid="storage-dialog"]')).toBeNull()
  expect(document.body.textContent).not.toContain('Sharing is unavailable')
})
