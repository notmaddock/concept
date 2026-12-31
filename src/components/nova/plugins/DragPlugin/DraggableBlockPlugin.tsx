/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 */

import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext'
import { useLexicalEditable } from '@lexical/react/useLexicalEditable'
import { eventFiles } from '@lexical/rich-text'
import { calculateZoomLevel } from '@lexical/utils'
import {
  $getEditor,
  $getNearestNodeFromDOMNode,
  $getNodeByKey,
  $getRoot,
  $getSelection,
  $onUpdate,
  BLUR_COMMAND,
  COMMAND_PRIORITY_HIGH,
  COMMAND_PRIORITY_LOW,
  DRAGOVER_COMMAND,
  DROP_COMMAND,
  getActiveElement,
  getActiveElementDeep,
  getComposedEventTarget,
  getParentElement,
  getRootOwnerDocument,
  IS_FIREFOX,
  isHTMLElement,
  mergeRegister,
  registerEventListener,
  registerEventListeners,
} from 'lexical'
import type { ElementNode, LexicalEditor, LexicalNode } from 'lexical'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { DragEvent as ReactDragEvent, JSX, ReactNode } from 'react'
import { createPortal } from 'react-dom'

import { $isPageContentNode } from '#/components/nova/pages/PageContentNode'
import { $isPageNode } from '#/components/nova/pages/PageNode'

import { Point } from './point'
import { Rectangle } from './rect'

const TARGET_LINE_HALF_HEIGHT = 2
const DRAG_DATA_FORMAT = 'application/x-lexical-drag-block'
const HANDLE_GAP = 12
const HANDLE_FALLBACK_WIDTH = 32

const Downward = 1
const Upward = -1
const Indeterminate = 0

function getCurrentIndex(keysLength: number, prevIndex: number): number {
  if (keysLength === 0) {
    return Infinity
  }
  if (prevIndex >= 0 && prevIndex < keysLength) {
    return prevIndex
  }

  return Math.floor(keysLength / 2)
}

/**
 * Resolves the container whose direct children are draggable. In paged mode
 * that is the PageContentNode under the pointer, not the root (whose children
 * are PageNodes).
 */
export function $getDragContainer(target: Node | null): ElementNode {
  const root = $getRoot()
  if (!(target instanceof Node)) {
    return root
  }
  const rootElement = $getEditor().getRootElement()
  if (!rootElement || !rootElement.contains(target)) {
    return root
  }
  let node: LexicalNode | null = $getNearestNodeFromDOMNode(target)
  while (node) {
    if ($isPageContentNode(node)) {
      return node
    }
    if ($isPageNode(node)) {
      return node.getContentNode()
    }
    node = node.getParent()
  }
  return root
}

function restoreEditorFocus(
  editor: LexicalEditor,
  rootElement: HTMLElement,
): void {
  rootElement.focus({ preventScroll: true })
  editor.update(() => {
    const selection = $getSelection()
    if (selection !== null && !selection.dirty) {
      selection.dirty = true
    }
  })
}

function getCollapsedMargins(elem: HTMLElement): {
  marginTop: number
  marginBottom: number
} {
  const view = elem.ownerDocument.defaultView
  const getMargin = (
    element: Element | null,
    margin: 'marginTop' | 'marginBottom',
  ): number =>
    element && view ? parseFloat(view.getComputedStyle(element)[margin]) : 0

  const { marginTop = '0', marginBottom = '0' } = view
    ? view.getComputedStyle(elem)
    : {}
  const prevElemSiblingMarginBottom = getMargin(
    elem.previousElementSibling,
    'marginBottom',
  )
  const nextElemSiblingMarginTop = getMargin(
    elem.nextElementSibling,
    'marginTop',
  )
  const collapsedTopMargin = Math.max(
    parseFloat(marginTop),
    prevElemSiblingMarginBottom,
  )
  const collapsedBottomMargin = Math.max(
    parseFloat(marginBottom),
    nextElemSiblingMarginTop,
  )

  return { marginBottom: collapsedBottomMargin, marginTop: collapsedTopMargin }
}

function getBlockElement(
  anchorElem: HTMLElement,
  editor: LexicalEditor,
  event: MouseEvent,
  prevIndexRef: { current: number },
  useEdgeAsDefault = false,
): HTMLElement | null {
  const anchorElementRect = anchorElem.getBoundingClientRect()
  const target = getComposedEventTarget(event)

  let blockElem: HTMLElement | null = null

  editor.read('latest', () => {
    const topLevelNodeKeys = $getDragContainer(
      target instanceof Node ? target : null,
    ).getChildrenKeys()

    if (useEdgeAsDefault) {
      const [firstNode, lastNode] = [
        editor.getElementByKey(topLevelNodeKeys[0]),
        editor.getElementByKey(topLevelNodeKeys[topLevelNodeKeys.length - 1]),
      ]

      const [firstNodeRect, lastNodeRect] = [
        firstNode != null ? firstNode.getBoundingClientRect() : undefined,
        lastNode != null ? lastNode.getBoundingClientRect() : undefined,
      ]

      if (firstNodeRect && lastNodeRect) {
        const firstNodeZoom = calculateZoomLevel(firstNode)
        const lastNodeZoom = calculateZoomLevel(lastNode)
        if (event.y / firstNodeZoom < firstNodeRect.top) {
          blockElem = firstNode
        } else if (event.y / lastNodeZoom > lastNodeRect.bottom) {
          blockElem = lastNode
        }

        if (blockElem) {
          return
        }
      }
    }

    let index = getCurrentIndex(topLevelNodeKeys.length, prevIndexRef.current)
    let direction = Indeterminate

    while (index >= 0 && index < topLevelNodeKeys.length) {
      const key = topLevelNodeKeys[index]
      const elem = editor.getElementByKey(key)
      if (elem === null) {
        break
      }
      const zoom = calculateZoomLevel(elem)
      const point = new Point(event.x / zoom, event.y / zoom)
      const domRect = Rectangle.fromDOM(elem)
      const { marginTop, marginBottom } = getCollapsedMargins(elem)
      const rect = domRect.generateNewRect({
        bottom: domRect.bottom + marginBottom,
        left: anchorElementRect.left,
        right: anchorElementRect.right,
        top: domRect.top - marginTop,
      })

      const {
        result,
        reason: { isOnTopSide, isOnBottomSide },
      } = rect.contains(point)

      if (result) {
        blockElem = elem
        prevIndexRef.current = index
        break
      }

      if (direction === Indeterminate) {
        if (isOnTopSide) {
          direction = Upward
        } else if (isOnBottomSide) {
          direction = Downward
        } else {
          // stop search block element
          direction = Infinity
        }
      }

      index += direction
    }
  })

  return blockElem
}

function setMenuPosition(
  targetElem: HTMLElement | null,
  floatingElem: HTMLElement,
  anchorElem: HTMLElement,
  zoomLevel: number,
) {
  if (!targetElem) {
    floatingElem.style.display = 'none'
    return
  }

  const targetRect = targetElem.getBoundingClientRect()
  const targetView = targetElem.ownerDocument.defaultView
  const targetStyle = targetView
    ? targetView.getComputedStyle(targetElem)
    : null
  const floatingElemRect = floatingElem.getBoundingClientRect()
  const anchorElementRect = anchorElem.getBoundingClientRect()

  // top left
  let targetCalculateHeight: number = targetStyle
    ? parseInt(targetStyle.lineHeight, 10)
    : NaN
  if (isNaN(targetCalculateHeight)) {
    // middle
    targetCalculateHeight = targetRect.bottom - targetRect.top
  }
  const top =
    (targetRect.top +
      (targetCalculateHeight -
        (floatingElemRect.height || targetCalculateHeight)) /
        2 -
      anchorElementRect.top +
      anchorElem.scrollTop) /
    zoomLevel

  const handleWidth = floatingElemRect.width || HANDLE_FALLBACK_WIDTH
  const left =
    targetRect.left - anchorElementRect.left - handleWidth - HANDLE_GAP

  floatingElem.style.display = 'flex'
  floatingElem.style.opacity = '1'
  floatingElem.style.transform = `translate(${left}px, ${top}px)`
}

function setDragImage(
  dataTransfer: DataTransfer,
  draggableBlockElem: HTMLElement,
) {
  const { transform } = draggableBlockElem.style

  // Remove dragImage borders
  draggableBlockElem.style.transform = 'translateZ(0)'
  dataTransfer.setDragImage(draggableBlockElem, 0, 0)

  setTimeout(() => {
    draggableBlockElem.style.transform = transform
  })
}

function setTargetLine(
  targetLineElem: HTMLElement,
  targetBlockElem: HTMLElement,
  mouseY: number,
  anchorElem: HTMLElement,
) {
  const targetRect = targetBlockElem.getBoundingClientRect()
  const { top: targetBlockElemTop, height: targetBlockElemHeight } = targetRect
  const { top: anchorTop, left: anchorLeft } =
    anchorElem.getBoundingClientRect()
  const { marginTop, marginBottom } = getCollapsedMargins(targetBlockElem)
  let lineTop = targetBlockElemTop
  if (mouseY >= targetBlockElemTop) {
    lineTop += targetBlockElemHeight + marginBottom / 2
  } else {
    lineTop -= marginTop / 2
  }

  const top =
    lineTop - anchorTop - TARGET_LINE_HALF_HEIGHT + anchorElem.scrollTop
  const left = targetRect.left - anchorLeft

  targetLineElem.style.transform = `translate(${left}px, ${top}px)`
  targetLineElem.style.width = `${targetRect.width}px`
  targetLineElem.style.opacity = '.4'
}

function hideTargetLine(targetLineElem: HTMLElement | null) {
  if (targetLineElem) {
    targetLineElem.style.opacity = '0'
    targetLineElem.style.transform = 'translate(-10000px, -10000px)'
  }
}

function useDraggableBlockMenu(
  editor: LexicalEditor,
  anchorElem: HTMLElement,
  menuRef: React.RefObject<HTMLElement | null>,
  targetLineRef: React.RefObject<HTMLElement | null>,
  isEditable: boolean,
  menuComponent: ReactNode,
  targetLineComponent: ReactNode,
  isOnMenu: (element: HTMLElement) => boolean,
  onElementChanged?: (element: HTMLElement | null) => void,
): JSX.Element {
  const scrollerElem = getParentElement(anchorElem)

  const isDraggingBlockRef = useRef<boolean>(false)
  const prevIndexRef = useRef<number>(Infinity)
  const [draggableBlockElem, setDraggableBlockElemState] =
    useState<HTMLElement | null>(null)

  const setDraggableBlockElem = useCallback(
    (elem: HTMLElement | null) => {
      setDraggableBlockElemState(elem)
      if (onElementChanged) {
        onElementChanged(elem)
      }
    },
    [onElementChanged],
  )

  useEffect(() => {
    if (!isEditable || scrollerElem == null) {
      return
    }

    let frame: number | null = null
    let pending: MouseEvent | null = null

    function updateDraggableBlock(event: MouseEvent) {
      const target = getComposedEventTarget(event)
      if (!isHTMLElement(target)) {
        setDraggableBlockElem(null)
        return
      }

      if (isOnMenu(target)) {
        return
      }

      setDraggableBlockElem(
        getBlockElement(anchorElem, editor, event, prevIndexRef),
      )
    }

    // Pointer moves arrive faster than a layout measurement can settle, so
    // only the newest event of a frame is measured.
    function onMouseMove(event: MouseEvent) {
      pending = event
      if (frame !== null) return
      frame = requestAnimationFrame(() => {
        frame = null
        const latest = pending
        pending = null
        if (latest !== null) updateDraggableBlock(latest)
      })
    }

    function onMouseLeave() {
      pending = null
      setDraggableBlockElem(null)
    }

    const unregister = registerEventListeners(scrollerElem, {
      mouseleave: onMouseLeave,
      mousemove: onMouseMove,
    })
    return () => {
      unregister()
      if (frame !== null) {
        cancelAnimationFrame(frame)
        frame = null
      }
    }
  }, [
    scrollerElem,
    anchorElem,
    editor,
    isEditable,
    isOnMenu,
    setDraggableBlockElem,
  ])

  useEffect(() => {
    const zoomLevel = calculateZoomLevel(editor.getRootElement(), true)
    if (menuRef.current) {
      setMenuPosition(
        draggableBlockElem,
        menuRef.current,
        anchorElem,
        zoomLevel,
      )
    }
  }, [editor, anchorElem, draggableBlockElem, menuRef])

  useEffect(() => {
    function onDragover(event: DragEvent): boolean {
      if (!isDraggingBlockRef.current) {
        return false
      }
      const [isFileTransfer] = eventFiles(event)
      if (isFileTransfer) {
        return false
      }
      const pageY = event.pageY
      // Composed target so the zoom level is read from the real element rather
      // than the shadow host when the editor is in a shadow tree.
      const target = getComposedEventTarget(event)
      if (!isHTMLElement(target)) {
        return false
      }
      const targetBlockElem = getBlockElement(
        anchorElem,
        editor,
        event,
        prevIndexRef,
        true,
      )
      const targetLineElem = targetLineRef.current
      if (targetBlockElem === null || targetLineElem === null) {
        return false
      }
      setTargetLine(
        targetLineElem,
        targetBlockElem,
        pageY / calculateZoomLevel(target),
        anchorElem,
      )
      // Prevent default event to be able to trigger onDrop events
      event.preventDefault()
      return true
    }

    function $onDrop(event: DragEvent): boolean {
      if (!isDraggingBlockRef.current) {
        return false
      }
      const [isFileTransfer] = eventFiles(event)
      if (isFileTransfer) {
        return false
      }
      const { dataTransfer, pageY } = event
      // Composed target so the zoom level is read from the real element rather
      // than the shadow host when the editor is in a shadow tree.
      const target = getComposedEventTarget(event)
      const dragData =
        dataTransfer != null ? dataTransfer.getData(DRAG_DATA_FORMAT) : ''
      const draggedNode = $getNodeByKey(dragData)
      if (!draggedNode) {
        return false
      }
      if (!isHTMLElement(target)) {
        return false
      }
      const targetBlockElem = getBlockElement(
        anchorElem,
        editor,
        event,
        prevIndexRef,
        true,
      )
      if (!targetBlockElem) {
        return false
      }
      const targetNode = $getNearestNodeFromDOMNode(targetBlockElem)
      if (!targetNode) {
        return false
      }
      if (targetNode === draggedNode) {
        // Firefox-specific fix: Even when no move occurs, restore focus to ensure cursor visibility
        if (IS_FIREFOX) {
          editor.focus()
        }
        return true
      }
      const targetBlockElemTop = targetBlockElem.getBoundingClientRect().top
      if (pageY / calculateZoomLevel(target) >= targetBlockElemTop) {
        targetNode.insertAfter(draggedNode)
      } else {
        targetNode.insertBefore(draggedNode)
      }
      setDraggableBlockElem(null)
      prevIndexRef.current = Infinity

      // Firefox-specific fix: Use editor.focus() after drop to properly restore
      // both focus and selection. This ensures cursor visibility immediately.
      if (IS_FIREFOX) {
        // Using $onUpdate ensures this happens after the current update cycle finishes
        $onUpdate(() => {
          editor.focus()
        })
      }

      return true
    }

    return mergeRegister(
      editor.registerCommand(
        DRAGOVER_COMMAND,
        (event) => {
          return onDragover(event)
        },
        COMMAND_PRIORITY_LOW,
      ),
      editor.registerCommand(
        DROP_COMMAND,
        (event) => {
          return $onDrop(event)
        },
        COMMAND_PRIORITY_HIGH,
      ),
    )
  }, [anchorElem, editor, targetLineRef, setDraggableBlockElem])

  // Firefox-specific: Prevent blur when clicking on drag handle to maintain cursor visibility.
  // Firefox fires blur before dragstart, causing focus loss. We detect this by checking if
  // the blur's relatedTarget is on the menu using isOnMenu, then restore focus synchronously.
  useEffect(() => {
    if (!IS_FIREFOX || !isEditable) {
      return
    }

    return mergeRegister(
      editor.registerRootListener((rootElement) => {
        function onBlur(event: FocusEvent) {
          const relatedTarget = event.relatedTarget
          if (isHTMLElement(relatedTarget) && isOnMenu(relatedTarget)) {
            // Blur is caused by clicking on drag handle - restore focus immediately
            // to prevent cursor from disappearing. This must be synchronous to work.
            if (rootElement) {
              restoreEditorFocus(editor, rootElement)
            }
            // Prevent the event from propagating to LexicalEvents handler
            event.stopImmediatePropagation()
          }
        }

        if (rootElement) {
          return registerEventListener(rootElement, 'blur', onBlur, true)
        }
      }),
      // Intercept BLUR_COMMAND if focus is on the menu (fallback in case event propagation wasn't stopped)
      editor.registerCommand(
        BLUR_COMMAND,
        () => {
          const rootElement = editor.getRootElement()
          // getActiveElementDeep so the menu is found whether it is portaled
          // into the light DOM or inside a shadow root (where
          // document.activeElement only reports the shadow host).
          const activeElement = getActiveElementDeep(
            getRootOwnerDocument(rootElement),
          )
          if (
            rootElement &&
            isHTMLElement(activeElement) &&
            isOnMenu(activeElement)
          ) {
            // Focus is on menu - restore to root and prevent blur command
            restoreEditorFocus(editor, rootElement)
            return true // Prevent command from propagating
          }
          return false
        },
        COMMAND_PRIORITY_HIGH,
      ),
    )
  }, [editor, isEditable, isOnMenu])

  function onDragStart(event: ReactDragEvent<HTMLDivElement>): void {
    const dataTransfer = event.dataTransfer
    if (!draggableBlockElem) {
      return
    }

    setDragImage(dataTransfer, draggableBlockElem)
    let nodeKey = ''
    editor.update(() => {
      const node = $getNearestNodeFromDOMNode(draggableBlockElem)
      if (node) {
        nodeKey = node.getKey()
      }
    })
    isDraggingBlockRef.current = true
    dataTransfer.setData(DRAG_DATA_FORMAT, nodeKey)

    // Firefox-specific: Restore focus synchronously after drag starts to prevent cursor loss.
    // The blur handler should have already restored focus, but we do it here as a fallback
    // and to ensure selection is properly maintained during drag.
    if (IS_FIREFOX) {
      const rootElement = editor.getRootElement()
      // getActiveElement rather than document.activeElement, which reports the
      // shadow host when the editor is in a shadow root.
      if (
        rootElement !== null &&
        getActiveElement(rootElement) !== rootElement
      ) {
        // Restore focus synchronously - don't use requestAnimationFrame as blur already happened
        // and we need immediate focus restoration to maintain cursor visibility
        restoreEditorFocus(editor, rootElement)
      }
    }
  }

  function onDragEnd(): void {
    isDraggingBlockRef.current = false
    hideTargetLine(targetLineRef.current)
    prevIndexRef.current = Infinity

    const rootElement = editor.getRootElement()
    if (rootElement !== null && getActiveElement(rootElement) !== rootElement) {
      restoreEditorFocus(editor, rootElement)
    }
  }
  return createPortal(
    <>
      <div draggable={true} onDragStart={onDragStart} onDragEnd={onDragEnd}>
        {isEditable && menuComponent}
      </div>
      {targetLineComponent}
    </>,
    anchorElem,
  )
}

/**
 * Renders a draggable handle and drop-target line that let users reorder
 * top-level blocks by dragging. You supply the handle and target-line elements
 * via `menuComponent`/`menuRef` and `targetLineComponent`/`targetLineRef`, an
 * `anchorElem` to portal them into (defaults to `document.body`), and an
 * `isOnMenu` predicate used to detect interactions with the handle.
 *
 * @experimental The API may change in a future release.
 * @returns A portal containing the drag handle and target line.
 */
export function DraggableBlockPlugin_EXPERIMENTAL({
  anchorElem = document.body,
  menuRef,
  targetLineRef,
  menuComponent,
  targetLineComponent,
  isOnMenu,
  onElementChanged,
}: {
  anchorElem?: HTMLElement
  menuRef: React.RefObject<HTMLElement | null>
  targetLineRef: React.RefObject<HTMLElement | null>
  menuComponent: ReactNode
  targetLineComponent: ReactNode
  isOnMenu: (element: HTMLElement) => boolean
  onElementChanged?: (element: HTMLElement | null) => void
}): JSX.Element {
  const [editor] = useLexicalComposerContext()
  // Subscribed rather than read off the editor, so that setEditable() actually
  // re-renders the handle. useLexicalEditable also handles StrictMode and
  // concurrent rendering correctly.
  const isEditable = useLexicalEditable()
  return useDraggableBlockMenu(
    editor,
    anchorElem,
    menuRef,
    targetLineRef,
    isEditable,
    menuComponent,
    targetLineComponent,
    isOnMenu,
    onElementChanged,
  )
}
