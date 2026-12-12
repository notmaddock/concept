import {
  $getState,
  $isElementNode,
  $setState,
  createState,
  DEFAULT_EDITOR_DOM_CONFIG,
} from 'lexical'
import type { ElementNode, LexicalNode } from 'lexical'
import { $copyBlockFormatIndent } from '@lexical/selection'
import { $copyHeadingId } from './outline/outline'

const properties = ['line-height', 'margin-top', 'margin-bottom'] as const
// ElementNode's generic style is not serialized; NodeState survives save and collaboration.
const paragraphStyleState = createState('paragraphStyle', {
  parse: (value) => (typeof value === 'string' ? value : ''),
})

export function $getParagraphStyle(node: LexicalNode) {
  return $getState(node, paragraphStyleState)
}

export function $setParagraphStyle(node: ElementNode, value: string) {
  $setState(node, paragraphStyleState, value)
}

export function $copyBlockProperties(previous: ElementNode, next: ElementNode) {
  $copyBlockFormatIndent(previous, next)
  next.setDirection(previous.getDirection())
  $setParagraphStyle(next, $getParagraphStyle(previous))
  $copyHeadingId(previous, next)
}

let styleHelper: CSSStyleDeclaration | null = null

function getStyleHelper(): CSSStyleDeclaration | null {
  if (typeof document === 'undefined') return null
  if (!styleHelper) {
    styleHelper = document.createElement('span').style
  }
  return styleHelper
}

function $decorateParagraph(node: LexicalNode, dom: HTMLElement) {
  if (!$isElementNode(node)) return
  const style = getStyleHelper()
  if (!style) return
  style.cssText = $getParagraphStyle(node)
  for (const property of properties) {
    const value = style.getPropertyValue(property)
    if (value) dom.style.setProperty(property, value)
    else dom.style.removeProperty(property)
  }
}

export const paragraphDOM = {
  $decorateDOM: (
    node: LexicalNode,
    _previous: LexicalNode | null,
    dom: HTMLElement,
  ) => {
    $decorateParagraph(node, dom)
  },
  $exportDOM: (
    node: LexicalNode,
    editor: Parameters<typeof DEFAULT_EDITOR_DOM_CONFIG.$exportDOM>[1],
  ) => {
    const output = DEFAULT_EDITOR_DOM_CONFIG.$exportDOM(node, editor)
    const after = output.after
    return {
      ...output,
      after: (
        element: HTMLElement | DocumentFragment | Text | null | undefined,
      ) => {
        const result = after ? after.call(node, element) : element
        if (result instanceof HTMLElement) $decorateParagraph(node, result)
        return result
      },
    }
  },
}
