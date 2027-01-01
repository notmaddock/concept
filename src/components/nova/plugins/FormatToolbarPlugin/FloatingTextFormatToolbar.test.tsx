import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { createEditor } from 'lexical'
import { expect, it, vi } from 'vitest'
import { FloatingTextFormatToolbar } from './FloatingTextFormatToolbar'

const mocks = vi.hoisted(() => ({ run: vi.fn() }))

vi.mock('#/components/documents/navigation-menus/use-format-actions', () => ({
  useFormatActions: () => ({ run: mocks.run, checked: () => false }),
}))
vi.mock('./TypographyControls', () => ({
  TypographyControls: () => null,
  FormatIcon: ({ label, onClick }: { label: string; onClick?: () => void }) => (
    <button onClick={onClick}>{label}</button>
  ),
}))
vi.mock('./FormatOptions', () => ({
  FormatOptionsPopover: () => null,
  toolbarActions: [],
}))
vi.mock('./ColorSelect', () => ({ ColorSelect: () => null }))
vi.mock('./MoreFormatting', () => ({
  MoreFormatting: () => <button>More formatting</button>,
}))

it('docks formatting above the keyboard and follows the visible viewport', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const pointer = Object.assign(new EventTarget(), { matches: true })
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) =>
      query === '(pointer: coarse)'
        ? pointer
        : {
            matches: false,
            addEventListener: vi.fn(),
            removeEventListener: vi.fn(),
          },
    ),
  )
  const viewport = Object.assign(new EventTarget(), {
    height: 400,
    width: 375,
    offsetTop: 20,
    offsetLeft: 0,
  })
  vi.stubGlobal('visualViewport', viewport)
  vi.stubGlobal('innerHeight', 800)
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  try {
    await act(() =>
      root.render(
        <FloatingTextFormatToolbar
          editor={createEditor()}
          isOpen
          rangeRect={{ top: 20, left: 10, width: 100, height: 20 }}
          formatState={{
            isBold: false,
            isItalic: false,
            isUnderline: false,
            isStrikethrough: false,
            isCode: false,
            isSubscript: false,
            isSuperscript: false,
            isLink: false,
          }}
          onOpenChange={vi.fn()}
        />,
      ),
    )
    const toolbar = document.querySelector<HTMLElement>('[data-mobile="true"]')!
    expect(toolbar.style.bottom).toBe('380px')
    expect(toolbar.style.width).toBe('375px')
    viewport.height = 500
    viewport.offsetTop = 0
    await act(() => viewport.dispatchEvent(new Event('resize')))
    expect(toolbar.style.bottom).toBe('300px')
    expect(toolbar.querySelector('button')?.textContent).toBe('Bold')
    const scroll = toolbar.querySelector('[data-format-scroll]')!
    const more = Array.from(toolbar.querySelectorAll('button')).find(
      (button) => button.textContent === 'More formatting',
    )!
    expect(scroll.contains(more)).toBe(false)
    expect(more.parentElement?.className).toContain('shrink-0')
    pointer.matches = false
    await act(() => pointer.dispatchEvent(new Event('change')))
    expect(document.querySelector('[data-mobile="true"]')).toBeNull()
    expect(
      document.querySelector('[data-format-toolbar][role="toolbar"]'),
    ).not.toBeNull()
  } finally {
    await act(() => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
  }
})

it('clears formatting in a single tap from the initial toolbar', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const pointer = Object.assign(new EventTarget(), { matches: true })
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) =>
      query === '(pointer: coarse)'
        ? pointer
        : {
            matches: false,
            addEventListener: vi.fn(),
            removeEventListener: vi.fn(),
          },
    ),
  )
  const viewport = Object.assign(new EventTarget(), {
    height: 400,
    width: 375,
    offsetTop: 0,
    offsetLeft: 0,
  })
  vi.stubGlobal('visualViewport', viewport)
  vi.stubGlobal('innerHeight', 800)
  mocks.run.mockClear()
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  try {
    await act(() =>
      root.render(
        <FloatingTextFormatToolbar
          editor={createEditor()}
          isOpen
          rangeRect={{ top: 20, left: 10, width: 100, height: 20 }}
          formatState={{
            isBold: false,
            isItalic: false,
            isUnderline: false,
            isStrikethrough: false,
            isCode: false,
            isSubscript: false,
            isSuperscript: false,
            isLink: false,
          }}
          onOpenChange={vi.fn()}
        />,
      ),
    )
    const toolbar = document.querySelector<HTMLElement>('[data-mobile="true"]')!
    const clear = Array.from(toolbar.querySelectorAll('button')).find(
      (button) => button.textContent === 'Clear formatting',
    )!
    await act(() => {
      clear.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(mocks.run).toHaveBeenCalledExactlyOnceWith({
      kind: 'clear',
      value: 'text',
    })
    expect(toolbar.contains(clear)).toBe(true)
  } finally {
    await act(() => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
  }
})
