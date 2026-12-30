import { act } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { packageLimits } from '#/lib/documents/limits'
import { setupTestRoot } from '#/test/react-test'
import { RenameDocumentDialog } from './RenameDocumentDialog'

const harness = setupTestRoot()

beforeEach(() => {
  vi.clearAllMocks()
})

function dialogInput() {
  return document.querySelector<HTMLInputElement>('[role="dialog"] input')!
}

function button(label: string) {
  const found = Array.from(document.querySelectorAll('button')).find(
    (item) => item.textContent.trim() === label,
  )
  expect(found).toBeDefined()
  return found!
}

async function renderDialog(
  onRename: (name: string) => Promise<boolean>,
  onClose: () => void = () => {},
) {
  await act(async () => {
    harness.root.render(
      <RenameDocumentDialog
        name="First"
        onRename={onRename}
        onClose={onClose}
      />,
    )
  })
}

async function typeName(value: string) {
  const input = dialogInput()
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

async function clickSave() {
  await act(async () => {
    button('Save').click()
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

it('enforces the shared name limit and blocks blank saves', async () => {
  await renderDialog(vi.fn(async () => true))
  expect(dialogInput().maxLength).toBe(packageLimits.nameCharacters)
  expect(button('Save').disabled).toBe(false)
  await typeName('  ')
  expect(button('Save').disabled).toBe(true)
})

it('submits the entered name and closes when the rename succeeds', async () => {
  const onRename = vi.fn(async () => true)
  const onClose = vi.fn()
  await renderDialog(onRename, onClose)
  await typeName('  New name  ')
  await clickSave()
  expect(onRename).toHaveBeenCalledExactlyOnceWith('  New name  ')
  expect(onClose).toHaveBeenCalledOnce()
})

it('keeps the dialog open when the rename is rejected', async () => {
  const onRename = vi.fn(async () => false)
  const onClose = vi.fn()
  await renderDialog(onRename, onClose)
  await typeName('New name')
  await clickSave()
  expect(onRename).toHaveBeenCalledExactlyOnceWith('New name')
  expect(onClose).not.toHaveBeenCalled()
  expect(document.querySelector('[role="dialog"]')).not.toBeNull()
})
