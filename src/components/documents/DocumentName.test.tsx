import { act } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import type { DocumentStorage } from '#/lib/documents/storage'
import { packageLimits } from '#/lib/documents/limits'
import { useDocuments } from '#/hooks/use-documents'
import { setupTestRoot } from '#/test/react-test'
import { waitForAct } from '#/test/wait-for-act'
import { DocumentName } from './DocumentName'

vi.mock('sonner', () => ({ toast: { error: vi.fn() } }))

const navigate = vi.hoisted(() => vi.fn())
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => navigate }))
vi.mock('#/lib/documents/storage', () => ({ localDocumentStorage: {} }))

const harness = setupTestRoot()

const first = { id: 'first', name: 'First', updatedAt: 1 }
const second = { id: 'second', name: 'Second', updatedAt: 2 }
let storage: DocumentStorage

beforeEach(() => {
  navigate.mockReset()
  vi.mocked(toast.error).mockClear()
  storage = {
    subscribe: vi.fn().mockReturnValue(() => {}),
    list: vi.fn().mockResolvedValue([first, second]),
    get: vi.fn().mockResolvedValue(first),
    create: vi.fn(),
    rename: vi.fn(),
    delete: vi.fn(),
    open: vi.fn(),
  }
})

function Harness() {
  const { document, renameDocument } = useDocuments('first', storage)
  if (!document) return null
  return (
    <DocumentName
      key={`${document.id}:${document.name}`}
      name={document.name}
      onSave={renameDocument}
    />
  )
}

function nameInput() {
  return harness.container.querySelector<HTMLInputElement>(
    'input[aria-label="Document name"]',
  )!
}

async function renderHeader() {
  await act(async () => {
    harness.root.render(<Harness />)
    await Promise.resolve()
  })
  expect(nameInput().value).toBe('First')
}

async function editName(value: string) {
  const input = nameInput()
  await act(async () => {
    input.focus()
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => {
    input.blur()
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

it('restores the canonical name when a blank header rename is rejected', async () => {
  await renderHeader()
  await editName('  ')
  await waitForAct(() => expect(nameInput().value).toBe('First'))
  expect(storage.rename).not.toHaveBeenCalled()
  expect(toast.error).toHaveBeenCalledExactlyOnceWith(
    'The document name cannot be blank.',
    { id: 'document-rename:first' },
  )
})

it('rejects an over-length header paste and restores the canonical name', async () => {
  await renderHeader()
  await editName('x'.repeat(packageLimits.nameCharacters + 1))
  await waitForAct(() => expect(nameInput().value).toBe('First'))
  expect(storage.rename).not.toHaveBeenCalled()
  expect(toast.error).toHaveBeenCalledExactlyOnceWith(
    `Document names are limited to ${packageLimits.nameCharacters} characters.`,
    { id: 'document-rename:first' },
  )
})

it('restores the canonical name and toasts once when the storage write fails', async () => {
  vi.mocked(storage.rename).mockRejectedValue(new Error('Storage unavailable'))
  await renderHeader()
  await editName('New name')
  await waitForAct(() => expect(nameInput().value).toBe('First'))
  expect(storage.rename).toHaveBeenCalledWith('first', 'New name')
  expect(toast.error).toHaveBeenCalledExactlyOnceWith(
    'Could not save the document name. Please try again.',
    { id: 'drive-rename:first' },
  )
})

it('saves a valid header rename and reflects the stored name', async () => {
  vi.mocked(storage.rename).mockResolvedValue({
    ...first,
    name: 'New name',
    updatedAt: 5,
  })
  await renderHeader()
  await editName('  New name  ')
  await waitForAct(() => expect(nameInput().value).toBe('New name'))
  expect(storage.rename).toHaveBeenCalledWith('first', 'New name')
  expect(toast.error).not.toHaveBeenCalled()
})
