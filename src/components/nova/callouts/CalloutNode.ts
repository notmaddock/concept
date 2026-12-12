import {
  $create,
  $createParagraphNode,
  $getDocument,
  $getState,
  $setState,
  createState,
  ElementNode,
} from 'lexical'
import type { RangeSelection } from 'lexical'

export const calloutTypes = [
  'Note',
  'Tip',
  'Important',
  'Warning',
  'Caution',
] as const
export type CalloutType = (typeof calloutTypes)[number]

export function parseCallout(value: unknown) {
  return typeof value === 'string'
    ? calloutTypes.find((kind) => kind.toLowerCase() === value.toLowerCase())
    : undefined
}

const kindState = createState('callout', {
  parse: (value) => parseCallout(value) ?? 'Note',
})

export class CalloutNode extends ElementNode {
  $config() {
    return this.config('callout', {
      extends: ElementNode,
      children: 'inline',
      importDOM: {
        aside: (element) => {
          const kind = parseCallout(element.dataset.conceptCallout)
          return kind
            ? {
                conversion: () => ({ node: $createCalloutNode(kind) }),
                priority: 2,
              }
            : null
        },
      },
    })
  }

  getKind() {
    return $getState(this, kindState)
  }

  createDOM() {
    const element = $getDocument().createElement('aside')
    element.dataset.conceptCallout = this.getKind()
    element.setAttribute('role', 'note')
    element.setAttribute('aria-label', this.getKind())
    return element
  }

  updateDOM(_previous: this, element: HTMLElement) {
    if (element.dataset.conceptCallout !== this.getKind()) {
      element.dataset.conceptCallout = this.getKind()
      element.setAttribute('aria-label', this.getKind())
    }
    return false
  }

  insertNewAfter(selection: RangeSelection, restoreSelection?: boolean) {
    const next = $createParagraphNode()
      .setTextFormat(selection.format)
      .setTextStyle(selection.style)
      .setDirection(this.getDirection())
    this.insertAfter(next, restoreSelection)
    return next
  }

  collapseAtStart() {
    this.replace($createParagraphNode(), true)
    return true
  }
}

export function $createCalloutNode(kind: CalloutType) {
  return $setState($create(CalloutNode), kindState, kind)
}
