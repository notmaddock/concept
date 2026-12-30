import { act } from 'react'
import { expect, it, vi, beforeEach } from 'vitest'
import type { ComponentType, ReactNode } from 'react'
import type * as TanStackRouter from '@tanstack/react-router'
import { setupTestRoot } from '#/test/react-test'
import { waitForAct } from '#/test/wait-for-act'
import { DriveError } from '#/lib/documents/drive/api'
import { Route } from './open/index'

const state = vi.hoisted(() => ({
  searchStr: '',
  connected: true,
  get: [] as Array<[string, string | undefined]>,
  navigate: [] as Array<unknown>,
  connect: 0,
  getError: undefined as Error | undefined,
  picker: vi.fn(),
  storageGet: vi.fn(),
}))

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof TanStackRouter>()),
  Link: ({ children }: { children?: ReactNode }) => <a href="/">{children}</a>,
  useLocation: ({
    select,
  }: {
    select: (location: { searchStr: string }) => unknown
  }) => select({ searchStr: state.searchStr }),
  useNavigate: () => (options: unknown) => {
    state.navigate.push(options)
  },
}))

vi.mock('#/lib/documents/drive/auth', () => ({
  prepareGoogleDriveAuth: vi.fn(async () => {}),
  isGoogleDriveConnected: () => state.connected,
  connectGoogleDrive: vi.fn(async () => {
    state.connect++
  }),
  isGoogleDriveAuthError: (error: unknown) =>
    error instanceof Error && error.name === 'GoogleDriveAuthError',
}))

vi.mock('#/lib/documents/document-storage', () => ({
  documentStorage: {
    get: state.storageGet,
  },
}))

vi.mock('#/lib/documents/drive/picker', () => ({
  openGooglePicker: state.picker,
}))

const OpenRoute = Route.options.component as ComponentType
const harness = setupTestRoot()

beforeEach(() => {
  state.searchStr = ''
  state.connected = true
  state.get = []
  state.navigate = []
  state.connect = 0
  state.getError = undefined
  state.picker.mockReset()
  state.storageGet.mockReset()
  state.storageGet.mockImplementation(
    async (id: string, resourceKey?: string) => {
      state.get.push([id, resourceKey])
      if (state.getError) throw state.getError
      return { id, name: 'Doc', updatedAt: 0 }
    },
  )
  vi.clearAllMocks()
})

function openState(value: object) {
  return `?state=${encodeURIComponent(JSON.stringify(value))}`
}

function findButton(label: string) {
  const button = Array.from(harness.container.querySelectorAll('button')).find(
    (item) => item.textContent.trim() === label,
  )
  if (!button) throw new Error(`Button "${label}" not found`)
  return button
}

async function click(label: string) {
  const button = findButton(label)
  await act(async () => {
    button.click()
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

it('opens the first Drive file with its resource key', async () => {
  state.searchStr = openState({
    action: 'open',
    ids: ['file-1', 'file-2'],
    resourceKeys: { 'file-1': 'key-1' },
  })
  await harness.render(<OpenRoute />)
  await waitForAct(() => {
    expect(state.get).toEqual([['Gfile-1', 'key-1']])
    expect(state.navigate).toEqual([
      { to: '/', hash: 'Gfile-1', replace: true },
    ])
  })
})

it('starts Google sign-in when Drive is not connected', async () => {
  state.connected = false
  state.searchStr = openState({ action: 'open', ids: ['file-1'] })
  await harness.render(<OpenRoute />)
  await waitForAct(() => expect(state.connect).toBe(1))
  expect(state.get).toEqual([])
})

it('offers the Drive picker when access was not granted', async () => {
  state.getError = new DriveError(403, 'No access')
  state.searchStr = openState({ action: 'open', ids: ['file-1'] })
  await harness.render(<OpenRoute />)
  await waitForAct(() =>
    expect(harness.container.textContent).toContain(
      'didn’t grant access to this document',
    ),
  )
  expect(harness.container.textContent).toContain('Choose in Google Drive')
})

it('explains a missing Drive launch state', async () => {
  await harness.render(<OpenRoute />)
  expect(harness.container.textContent).toContain(
    'doesn’t include a Google Drive document',
  )
})

it('keeps the recovery screen actionable when the Drive picker is cancelled', async () => {
  state.getError = new DriveError(403, 'No access')
  state.searchStr = openState({ action: 'open', ids: ['file-1'] })
  state.picker.mockResolvedValue(null)

  await harness.render(<OpenRoute />)
  await waitForAct(() =>
    expect(harness.container.textContent).toContain(
      'didn’t grant access to this document',
    ),
  )

  await click('Choose in Google Drive')
  await waitForAct(() => expect(state.picker).toHaveBeenCalledTimes(1))

  expect(harness.container.textContent).toContain(
    'didn’t grant access to this document',
  )
  expect(harness.container.textContent).toContain('Try again')
  expect(harness.container.textContent).toContain('Choose in Google Drive')

  state.getError = undefined
  state.get = []
  state.picker.mockResolvedValue({
    id: 'file-1',
    name: 'Doc',
    mimeType: 'application/vnd.concept+zip',
  })
  await click('Choose in Google Drive')
  await waitForAct(() => {
    expect(state.get).toEqual([['Gfile-1', undefined]])
    expect(state.navigate).toEqual([
      { to: '/', hash: 'Gfile-1', replace: true },
    ])
  })
})

it('shows picker progress on the button while keeping the recovery screen visible', async () => {
  state.getError = new DriveError(403, 'No access')
  state.searchStr = openState({ action: 'open', ids: ['file-1'] })

  let resolvePicker: (value: null) => void = () => {}
  state.picker.mockImplementation(
    () =>
      new Promise<null>((resolve) => {
        resolvePicker = resolve
      }),
  )

  await harness.render(<OpenRoute />)
  await waitForAct(() =>
    expect(harness.container.textContent).toContain(
      'didn’t grant access to this document',
    ),
  )

  await click('Choose in Google Drive')

  await waitForAct(() => {
    expect(harness.container.textContent).toContain('Opening picker…')
    expect(harness.container.textContent).toContain(
      'didn’t grant access to this document',
    )
  })

  await act(async () => {
    resolvePicker(null)
    await new Promise((resolve) => setTimeout(resolve, 0))
  })

  await waitForAct(() => {
    expect(harness.container.textContent).toContain('Choose in Google Drive')
    expect(harness.container.textContent).toContain('Try again')
  })
})

it('shows the loading screen while opening a valid picker selection', async () => {
  state.getError = new DriveError(403, 'No access')
  state.searchStr = openState({ action: 'open', ids: ['file-1'] })
  state.picker.mockResolvedValue({
    id: 'file-1',
    name: 'Doc',
    mimeType: 'application/vnd.concept+zip',
  })

  await harness.render(<OpenRoute />)
  await waitForAct(() =>
    expect(harness.container.textContent).toContain(
      'didn’t grant access to this document',
    ),
  )

  state.getError = undefined
  let resolveGet: (value: unknown) => void = () => {}
  state.storageGet.mockImplementation(
    (id: string, resourceKey?: string) =>
      new Promise((resolve) => {
        state.get.push([id, resourceKey])
        resolveGet = resolve
      }),
  )

  await click('Choose in Google Drive')

  await waitForAct(() => {
    expect(harness.container.textContent).toContain(
      'Opening from Google Drive…',
    )
    expect(harness.container.textContent).not.toContain(
      'didn’t grant access to this document',
    )
  })

  await act(async () => {
    resolveGet({ id: 'Gfile-1', name: 'Doc', updatedAt: 0 })
    await new Promise((resolve) => setTimeout(resolve, 0))
  })

  await waitForAct(() => {
    expect(state.navigate).toEqual([
      { to: '/', hash: 'Gfile-1', replace: true },
    ])
  })
})

it('disables Try again while the picker is open and re-enables it on cancel', async () => {
  state.getError = new DriveError(403, 'No access')
  state.searchStr = openState({ action: 'open', ids: ['file-1'] })

  let resolvePicker: (value: null) => void = () => {}
  state.picker.mockImplementation(
    () =>
      new Promise<null>((resolve) => {
        resolvePicker = resolve
      }),
  )

  await harness.render(<OpenRoute />)
  await waitForAct(() =>
    expect(harness.container.textContent).toContain(
      'didn’t grant access to this document',
    ),
  )

  await click('Choose in Google Drive')

  await waitForAct(() => {
    expect(findButton('Try again').disabled).toBe(true)
    expect(harness.container.textContent).toContain('Opening picker…')
  })

  await act(async () => {
    resolvePicker(null)
    await new Promise((resolve) => setTimeout(resolve, 0))
  })

  await waitForAct(() => {
    expect(findButton('Try again').disabled).toBe(false)
  })

  state.getError = undefined
  await click('Try again')
  await waitForAct(() => {
    expect(state.navigate).toEqual([
      { to: '/', hash: 'Gfile-1', replace: true },
    ])
  })
})

it('updates the error and re-enables buttons when the picker rejects', async () => {
  state.getError = new DriveError(403, 'No access')
  state.searchStr = openState({ action: 'open', ids: ['file-1'] })
  state.picker.mockRejectedValue(new Error('Picker failed to open.'))

  await harness.render(<OpenRoute />)
  await waitForAct(() =>
    expect(harness.container.textContent).toContain(
      'didn’t grant access to this document',
    ),
  )

  await click('Choose in Google Drive')

  await waitForAct(() => {
    expect(harness.container.textContent).toContain('Picker failed to open.')
  })

  expect(findButton('Try again').disabled).toBe(false)
  expect(findButton('Choose in Google Drive').disabled).toBe(false)
})
