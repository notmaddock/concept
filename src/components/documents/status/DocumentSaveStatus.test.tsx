import { act } from 'react'
import { expect, it, vi } from 'vitest'
import type { SaveStatus } from '#/lib/documents/sync'
import { DocumentSaveStatus } from './DocumentSaveStatus'
import { setupTestRoot } from '#/test/react-test'

const harness = setupTestRoot()

it.each<[SaveStatus['phase'], boolean, string]>([
  ['local', false, 'All changes saved locally'],
  ['synced', false, 'All changes saved to Drive'],
  ['pending', true, 'Waiting to save'],
  ['saving', true, 'Saving to Drive'],
  ['reconciling', true, 'Reconciling external changes'],
  ['offline', true, 'Offline'],
  ['auth-required', true, 'Reconnect Google Drive'],
])(
  'announces %s and expands only when useful',
  async (phase, expanded, label) => {
    await act(async () => {
      harness.root.render(
        <DocumentSaveStatus status={{ phase }} provider="google-drive" />,
      )
    })
    const trigger = harness.container.querySelector('button')!
    expect(trigger.getAttribute('aria-label')).toBe(label)
    expect(trigger.dataset.expanded).toBe(String(expanded))
    expect(
      trigger.querySelector('.document-save-status-label')?.textContent,
    ).toBe(label)
  },
)

it('identifies a local save destination', async () => {
  await act(async () => {
    harness.root.render(<DocumentSaveStatus status={{ phase: 'local' }} />)
  })
  const trigger = harness.container.querySelector('button')!
  const driveIcon = trigger.querySelector('svg')
  await act(async () => {
    harness.root.render(<DocumentSaveStatus status={{ phase: 'saving' }} />)
  })
  expect(trigger.getAttribute('aria-label')).toBe('Saving to this device')
  expect(trigger.querySelector('svg')).toBe(driveIcon)
  expect(trigger.dataset.expanded).toBe('false')
  expect(driveIcon?.classList.contains('animate-spin')).toBe(false)
})

it('offers a local retry and a download fallback after a local save error', async () => {
  const onRetry = vi.fn()
  const onDownload = vi.fn()
  await act(async () => {
    harness.root.render(
      <DocumentSaveStatus
        status={{ phase: 'error', error: 'Could not save locally.' }}
        onRetry={onRetry}
        onDownload={onDownload}
      />,
    )
  })
  const trigger = harness.container.querySelector('button')!
  expect(trigger.getAttribute('aria-label')).toBe('Could not save locally')
  await act(async () => trigger.click())
  const buttons = Array.from(document.body.querySelectorAll('button'))
  const retry = buttons.find(
    (button) => button.textContent === 'Retry local save',
  )!
  const download = buttons.find((button) =>
    button.textContent.includes('Download a copy'),
  )!
  expect(retry).toBeDefined()
  expect(download).toBeDefined()
  await act(async () => retry.click())
  expect(onRetry).toHaveBeenCalledOnce()
  await act(async () => download.click())
  expect(onDownload).toHaveBeenCalledOnce()
})

it('keeps Sync now and hides the download fallback for Drive documents', async () => {
  const onRetry = vi.fn()
  const onDownload = vi.fn()
  await act(async () => {
    harness.root.render(
      <DocumentSaveStatus
        status={{ phase: 'error' }}
        provider="google-drive"
        onRetry={onRetry}
        onDownload={onDownload}
      />,
    )
  })
  await act(async () => harness.container.querySelector('button')!.click())
  const buttons = Array.from(document.body.querySelectorAll('button'))
  expect(buttons.some((button) => button.textContent === 'Sync now')).toBe(true)
  expect(
    buttons.some((button) => button.textContent.includes('Download a copy')),
  ).toBe(false)
  expect(
    buttons.some((button) => button.textContent === 'Retry local save'),
  ).toBe(false)
})

it('uses a controlled offline switch and exposes the containing folder action', async () => {
  const onOfflineChange = vi.fn()
  const onOpenContainingFolder = vi.fn()
  const renderStatus = async (offlineAvailable: boolean) => {
    await act(async () => {
      harness.root.render(
        <DocumentSaveStatus
          status={{ phase: 'synced', offlineAvailable }}
          provider="google-drive"
          onOfflineChange={onOfflineChange}
          onOpenContainingFolder={onOpenContainingFolder}
        />,
      )
    })
  }
  const getSwitch = () =>
    document.body.querySelector<HTMLElement>('[role="switch"]')!
  await renderStatus(false)
  await act(async () => harness.container.querySelector('button')!.click())
  expect(getSwitch().getAttribute('aria-checked')).toBe('false')
  const label = getSwitch().closest('label')!
  expect(label.textContent).toContain('Available offline')
  await act(async () => label.click())
  expect(onOfflineChange).toHaveBeenCalledWith(true)
  await renderStatus(true)
  expect(getSwitch().getAttribute('aria-checked')).toBe('true')
  await act(async () => getSwitch().click())
  expect(onOfflineChange).toHaveBeenCalledWith(false)
  expect(onOfflineChange).toHaveBeenCalledTimes(2)
  const folder = Array.from(document.body.querySelectorAll('button')).find(
    (button) => button.textContent === 'Open containing folder',
  )!
  await act(async () => folder.click())
  expect(onOpenContainingFolder).toHaveBeenCalledOnce()
})

it('reports popover visibility so revision metadata is requested on open', async () => {
  const onOpenChange = vi.fn()
  await act(async () => {
    harness.root.render(
      <DocumentSaveStatus
        status={{ phase: 'local' }}
        onOpenChange={onOpenChange}
      />,
    )
  })
  expect(onOpenChange).not.toHaveBeenCalled()
  await act(async () => harness.container.querySelector('button')!.click())
  expect(onOpenChange).toHaveBeenCalledWith(true)
})

it('reports closing when unmounted while the popover is open', async () => {
  const onOpenChange = vi.fn()
  await act(async () => {
    harness.root.render(
      <DocumentSaveStatus
        status={{ phase: 'local' }}
        onOpenChange={onOpenChange}
      />,
    )
  })
  await act(async () => harness.container.querySelector('button')!.click())
  expect(onOpenChange).toHaveBeenCalledWith(true)
  await harness.render(null)
  expect(onOpenChange).toHaveBeenCalledWith(false)
})
