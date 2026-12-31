import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Root } from 'react-dom/client'
import { FloatingLinkEditor } from './FloatingLinkEditor'

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

async function renderEditor(url: string) {
  await act(async () =>
    root.render(
      <FloatingLinkEditor
        rect={{ top: 10, left: 10, width: 100, height: 20 }}
        url={url}
        text="Link text"
        onSubmit={() => true}
        onRemove={() => undefined}
        onClose={() => undefined}
      />,
    ),
  )
}

it('renders an allowed URL as a link', async () => {
  await renderEditor('https://example.com/path')

  const anchor = container.querySelector('a')
  expect(anchor?.getAttribute('href')).toBe('https://example.com/path')
  expect(anchor?.getAttribute('rel')).toBe('noopener noreferrer nofollow')
  expect(anchor?.textContent).toBe('https://example.com/path')
})

it('never turns a disallowed scheme into a clickable link', async () => {
  await renderEditor('javascript:alert(1)')

  expect(container.querySelector('a')).toBeNull()
  expect(container.textContent).toContain('javascript:alert(1)')
})
