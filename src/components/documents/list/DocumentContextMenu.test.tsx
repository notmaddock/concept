import { act } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { setupTestRoot } from '#/test/react-test'
import { toast } from 'sonner'
import type { ReactNode } from 'react'
import { DocumentContextMenu } from './DocumentContextMenu'
import {
  downloadDocumentRecoveryCopy,
  setDocumentOfflineAvailable,
} from '#/lib/documents/document-storage'

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children?: ReactNode }) => <a href="/">{children}</a>,
}))
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))
vi.mock('#/lib/documents/document-storage', () => ({
  setDocumentOfflineAvailable: vi.fn(async () => {}),
  downloadDocumentRecoveryCopy: vi.fn(async () => {}),
}))

const harness = setupTestRoot()
beforeEach(() => {
  vi.clearAllMocks()
})

async function openMenu(drive = true, offlineAvailable = true) {
  await act(() =>
    harness.root.render(
      <DocumentContextMenu
        id="Gfile"
        name="Example"
        driveFileId={drive ? 'file' : undefined}
        offlineAvailable={offlineAvailable}
        onDelete={async () => {}}
      >
        <span>Document</span>
      </DocumentContextMenu>,
    ),
  )
  await act(() =>
    harness.container
      .querySelector('[data-slot="context-menu-trigger"]')!
      .dispatchEvent(
        new MouseEvent('contextmenu', {
          bubbles: true,
          clientX: 20,
          clientY: 20,
        }),
      ),
  )
}

it('shows a checked offline menu item and toggles that document', async () => {
  await openMenu()
  const checkbox = document.querySelector<HTMLElement>(
    '[role="menuitemcheckbox"]',
  )!
  expect(checkbox.getAttribute('aria-checked')).toBe('true')
  expect(checkbox.textContent).toBe(' Available offline')
  expect(checkbox.querySelector('svg')).not.toBeNull()
  expect(document.body.textContent).toContain('Open containing folder')
  const driveLink = [...document.querySelectorAll('a')].find((link) =>
    link.textContent.includes('Open in Google Drive'),
  )
  expect(driveLink?.getAttribute('href')).toBe(
    'https://drive.google.com/file/d/file/view',
  )
  await act(() => checkbox.click())
  expect(setDocumentOfflineAvailable).toHaveBeenCalledWith('Gfile', false)
})

it('omits Drive actions for local documents', async () => {
  await openMenu(false)
  expect(document.querySelector('[role="menuitemcheckbox"]')).toBeNull()
  expect(document.body.textContent).not.toContain('Open containing folder')
  expect(document.body.textContent).not.toContain('Open in Google Drive')
})

it('shows an unchecked item when offline availability is off', async () => {
  await openMenu(true, false)
  expect(
    document
      .querySelector('[role="menuitemcheckbox"]')
      ?.getAttribute('aria-checked'),
  ).toBe('false')
})

interface DeleteMenuProps {
  id?: string
  name?: string
  driveFileId?: string
  readOnly?: boolean
  dirty?: boolean
  onDelete?: () => Promise<void>
}

async function renderMenu({
  onDelete = async () => {},
  ...props
}: DeleteMenuProps = {}) {
  await act(() =>
    harness.root.render(
      <DocumentContextMenu
        id={props.id ?? 'doc-1'}
        name={props.name ?? 'Example'}
        driveFileId={props.driveFileId}
        readOnly={props.readOnly}
        dirty={props.dirty}
        onDelete={onDelete}
      >
        <span>Document</span>
      </DocumentContextMenu>,
    ),
  )
  await act(() =>
    harness.container
      .querySelector('[data-slot="context-menu-trigger"]')!
      .dispatchEvent(
        new MouseEvent('contextmenu', {
          bubbles: true,
          clientX: 20,
          clientY: 20,
        }),
      ),
  )
  const deleteItem = [
    ...document.querySelectorAll<HTMLElement>('[role="menuitem"]'),
  ].find((item) => item.textContent.includes('Delete document'))!
  await act(async () => deleteItem.click())
}

function dialog() {
  return document.querySelector<HTMLElement>(
    '[data-slot="alert-dialog-content"]',
  )
}

function dialogTitle() {
  return dialog()?.querySelector('[data-slot="alert-dialog-title"]')
    ?.textContent
}

function dialogDescription() {
  return dialog()?.querySelector('[data-slot="alert-dialog-description"]')
    ?.textContent
}

function dialogButton(label: string) {
  return [...(dialog()?.querySelectorAll('button') ?? [])].find((button) =>
    button.textContent.includes(label),
  )
}

describe('delete confirmation', () => {
  it('names the permanent local delete for a local-only document and deletes on confirm', async () => {
    const onDelete = vi.fn(async () => {})
    await renderMenu({ id: 'local-1', name: 'Local doc', onDelete })
    expect(dialogTitle()).toBe('Delete “Local doc” permanently?')
    expect(dialogDescription()).toContain(
      '“Local doc” is stored only in this browser',
    )
    expect(dialogDescription()).toContain('permanently removes')
    expect(dialogButton('Download recovery copy')).toBeUndefined()
    await act(async () => dialogButton('Delete permanently')!.click())
    expect(onDelete).toHaveBeenCalledTimes(1)
    expect(dialog()).toBeNull()
  })

  it('names the Drive trash move for a writable Drive document and deletes on confirm', async () => {
    const onDelete = vi.fn(async () => {})
    await renderMenu({
      id: 'Gfile',
      name: 'Drive doc',
      driveFileId: 'file',
      readOnly: false,
      onDelete,
    })
    expect(dialogTitle()).toBe('Move “Drive doc” to trash?')
    expect(dialogDescription()).toContain('moved to trash in Google Drive')
    expect(dialogDescription()).toContain('local cached copy')
    await act(async () => dialogButton('Move to trash')!.click())
    expect(onDelete).toHaveBeenCalledTimes(1)
    expect(dialog()).toBeNull()
  })

  it('names the library removal for a view-only Drive document and deletes on confirm', async () => {
    const onDelete = vi.fn(async () => {})
    await renderMenu({
      id: 'Gview',
      name: 'Shared doc',
      driveFileId: 'view-file',
      readOnly: true,
      onDelete,
    })
    expect(dialogTitle()).toBe('Remove “Shared doc” from your library?')
    expect(dialogDescription()).toContain('stays in Google Drive')
    expect(dialogDescription()).toContain('local cached copy')
    await act(async () => dialogButton('Remove from library')!.click())
    expect(onDelete).toHaveBeenCalledTimes(1)
    expect(dialog()).toBeNull()
  })

  it('warns about unpublished changes and downloads a recovery copy before deleting', async () => {
    const onDelete = vi.fn(async () => {})
    await renderMenu({
      id: 'Gdirty',
      name: 'Draft',
      driveFileId: 'dirty-file',
      dirty: true,
      onDelete,
    })
    expect(dialogTitle()).toBe('Move “Draft” to trash?')
    expect(dialogDescription()).toContain('unpublished changes')
    expect(dialogDescription()).toContain('recovery copy')
    await act(async () => dialogButton('Download recovery copy')!.click())
    expect(downloadDocumentRecoveryCopy).toHaveBeenCalledWith('Gdirty')
    expect(onDelete).not.toHaveBeenCalled()
    expect(dialog()).not.toBeNull()
    await act(async () => dialogButton('Move to trash')!.click())
    expect(onDelete).toHaveBeenCalledTimes(1)
    expect(dialog()).toBeNull()
  })

  it('warns about unpublished changes on a local document too', async () => {
    const onDelete = vi.fn(async () => {})
    await renderMenu({
      id: 'local-dirty',
      name: 'Notes',
      dirty: true,
      onDelete,
    })
    expect(dialogTitle()).toBe('Delete “Notes” permanently?')
    expect(dialogDescription()).toContain('unpublished changes')
    expect(dialogButton('Download recovery copy')).toBeDefined()
  })

  it('warns about unpublished changes on a view-only Drive document', async () => {
    const onDelete = vi.fn(async () => {})
    await renderMenu({
      id: 'Gviewdirty',
      name: 'Shared draft',
      driveFileId: 'view-file',
      readOnly: true,
      dirty: true,
      onDelete,
    })
    expect(dialogTitle()).toBe('Remove “Shared draft” from your library?')
    expect(dialogDescription()).toContain('stays in Google Drive')
    expect(dialogDescription()).toContain('unpublished changes')
    await act(async () => dialogButton('Download recovery copy')!.click())
    expect(downloadDocumentRecoveryCopy).toHaveBeenCalledWith('Gviewdirty')
    expect(onDelete).not.toHaveBeenCalled()
    await act(async () => dialogButton('Remove from library')!.click())
    expect(onDelete).toHaveBeenCalledTimes(1)
    expect(dialog()).toBeNull()
  })

  it('reports a failed recovery copy once and keeps the dialog usable', async () => {
    vi.mocked(downloadDocumentRecoveryCopy).mockRejectedValueOnce(
      new Error('Disk full'),
    )
    const onDelete = vi.fn(async () => {})
    await renderMenu({
      id: 'Gdirty',
      driveFileId: 'file',
      dirty: true,
      onDelete,
    })
    await act(async () => dialogButton('Download recovery copy')!.click())
    expect(downloadDocumentRecoveryCopy).toHaveBeenCalledWith('Gdirty')
    expect(toast.error).toHaveBeenCalledTimes(1)
    expect(toast.error).toHaveBeenCalledWith('Disk full', {
      id: 'document-recovery-copy',
    })
    expect(dialog()).not.toBeNull()
    expect(dialogButton('Download recovery copy')!.disabled).toBe(false)
    expect(dialogButton('Move to trash')!.disabled).toBe(false)
    expect(onDelete).not.toHaveBeenCalled()
  })

  it.each([
    {
      label: 'local',
      props: {},
      action: 'Delete permanently',
      pending: 'Deleting…',
    },
    {
      label: 'writable Drive',
      props: { driveFileId: 'file' },
      action: 'Move to trash',
      pending: 'Moving to trash…',
    },
    {
      label: 'view-only Drive',
      props: { driveFileId: 'file', readOnly: true },
      action: 'Remove from library',
      pending: 'Removing…',
    },
  ])(
    'shows "$pending" while the $label delete is in flight and blocks Escape',
    async ({ props, action, pending }) => {
      let finish!: () => void
      const onDelete = vi.fn(
        () => new Promise<void>((resolve) => (finish = resolve)),
      )
      await renderMenu({ ...props, onDelete })
      await act(async () => dialogButton(action)!.click())
      expect(dialogButton(pending)).toBeDefined()
      await act(async () =>
        document.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
        ),
      )
      expect(dialog()).not.toBeNull()
      expect(onDelete).toHaveBeenCalledTimes(1)
      await act(async () => finish())
      expect(dialog()).toBeNull()
    },
  )

  it.each([
    { label: 'local', props: {} },
    { label: 'writable Drive', props: { driveFileId: 'file' } },
    {
      label: 'view-only Drive',
      props: { driveFileId: 'file', readOnly: true },
    },
    { label: 'unsynced Drive', props: { driveFileId: 'file', dirty: true } },
  ])(
    'leaves every copy untouched when the $label delete is cancelled',
    async ({ props }) => {
      const onDelete = vi.fn(async () => {})
      await renderMenu({ ...props, onDelete })
      expect(dialog()).not.toBeNull()
      if (props.dirty)
        await act(async () => dialogButton('Download recovery copy')!.click())
      await act(async () =>
        dialog()!
          .querySelector<HTMLButtonElement>(
            '[data-slot="alert-dialog-cancel"]',
          )!
          .click(),
      )
      expect(onDelete).not.toHaveBeenCalled()
      expect(dialog()).toBeNull()
    },
  )
})
