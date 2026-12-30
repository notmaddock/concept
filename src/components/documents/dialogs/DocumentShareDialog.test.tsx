import { act } from 'react'
import type { ComponentProps } from 'react'
import { expect, it, vi } from 'vitest'
import { setupTestRoot } from '#/test/react-test'
import { DocumentShareDialog } from './DocumentShareDialog'

vi.mock('#/lib/documents/drive/api', () => ({
  driveFileUrl: (id: string) => `https://drive.google.com/file/d/${id}/view`,
}))

const harness = setupTestRoot()

type Props = ComponentProps<typeof DocumentShareDialog>

async function renderDialog(props: Partial<Props> = {}) {
  const onOpenChange = vi.fn()
  const onSaveToDrive = vi.fn()
  const onDownload = vi.fn()
  await harness.render(
    <DocumentShareDialog
      open
      onOpenChange={onOpenChange}
      onSaveToDrive={onSaveToDrive}
      onDownload={onDownload}
      driveAvailable
      {...props}
    />,
  )
  return { onOpenChange, onSaveToDrive, onDownload }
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

it('links to Drive sharing for a Drive document', async () => {
  await renderDialog({ driveFileId: 'file-1' })
  expect(document.body.textContent).toContain('Share in Google Drive')
  expect(document.querySelector('a')?.getAttribute('href')).toBe(
    'https://drive.google.com/file/d/file-1/view',
  )
  expect(
    Array.from(document.querySelectorAll('button')).some(
      (item) => item.textContent.trim() === 'Save to Google Drive',
    ),
  ).toBe(false)
})

it('saves a local copy to Google Drive when Drive is available', async () => {
  const { onOpenChange, onSaveToDrive, onDownload } = await renderDialog()
  expect(document.body.textContent).toContain('Sharing is unavailable')
  await clickButton('Save to Google Drive')
  expect(onSaveToDrive).toHaveBeenCalledOnce()
  expect(onDownload).not.toHaveBeenCalled()
  expect(onOpenChange).toHaveBeenCalledWith(false)
})

it('offers a native download for a local document when Drive is unavailable', async () => {
  const { onOpenChange, onSaveToDrive, onDownload } = await renderDialog({
    driveAvailable: false,
  })
  await clickButton('Download a copy')
  expect(onDownload).toHaveBeenCalledOnce()
  expect(onSaveToDrive).not.toHaveBeenCalled()
  expect(onOpenChange).toHaveBeenCalledWith(false)
})
