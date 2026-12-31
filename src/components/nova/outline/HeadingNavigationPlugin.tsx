import { useEffect } from 'react'
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext'
import { $isHeadingNode } from '@lexical/rich-text'
import {
  $getNodeByKey,
  SKIP_SCROLL_INTO_VIEW_TAG,
  mergeRegister,
} from 'lexical'
import type { LexicalEditor, NodeKey } from 'lexical'
import {
  documentIdFromHash,
  headingFragment,
  headingFromFragment,
} from '#/lib/documents/document-url'
import { readOutline } from './outline'
import type { OutlineHeading } from './outline'

const visited = new WeakMap<LexicalEditor, string>()

export function jumpToHeading(editor: LexicalEditor, key: NodeKey) {
  const heading = editor.getElementByKey(key)
  if (!heading) return
  if (editor.isEditable()) {
    editor.getRootElement()?.focus({ preventScroll: true })
    editor.update(
      () => {
        const node = $getNodeByKey(key)
        if ($isHeadingNode(node)) node.selectStart()
      },
      { tag: SKIP_SCROLL_INTO_VIEW_TAG },
    )
  } else {
    heading.focus({ preventScroll: true })
  }
  heading.scrollIntoView({ block: 'start', inline: 'nearest' })
}

export function openHeading(editor: LexicalEditor, key: NodeKey, id: string) {
  const hash = `#${headingFragment(id, window.location)}`
  visited.set(editor, hash)
  if (window.location.hash !== hash) window.location.hash = hash
  jumpToHeading(editor, key)
}

export function HeadingNavigationPlugin({
  ready,
  documentId,
}: {
  ready: boolean
  documentId?: string
}) {
  const [editor] = useLexicalComposerContext()

  useEffect(() => {
    if (!ready) return
    let anchors = new Set<HTMLElement>()
    let syncedOutline: readonly OutlineHeading[] | null = null
    let syncedHash: string | null = null
    const isUnchanged = (outline: readonly OutlineHeading[], hash: string) =>
      hash === syncedHash &&
      syncedOutline !== null &&
      syncedOutline.length === outline.length &&
      syncedOutline.every((heading, index) => {
        const next = outline[index]
        return (
          heading.key === next.key &&
          heading.id === next.id &&
          heading.level === next.level &&
          heading.text === next.text &&
          heading.page === next.page
        )
      })
    const synchronize = (state = editor.getEditorState(), force = false) => {
      const { pathname, hash } = window.location
      if (
        pathname === '/' &&
        documentId &&
        documentIdFromHash(hash.slice(1)) !== documentId
      )
        return
      const outline = readOutline(state)
      // Editor updates that leave the outline and the fragment untouched would
      // only rewrite the same id and tabindex attributes.
      if (!force && isUnchanged(outline, hash)) return
      syncedOutline = outline
      syncedHash = hash
      const destination = headingFromFragment(hash)
      const nextAnchors = new Set<HTMLElement>()
      let target: NodeKey | undefined
      for (const { key, id } of outline) {
        const element = editor.getElementByKey(key)
        if (!element) continue
        const fragment = headingFragment(id, window.location)
        if (element.id !== fragment) element.id = fragment
        if (!anchors.delete(element)) element.tabIndex = -1
        nextAnchors.add(element)
        if (id === destination) target = key
      }
      for (const element of anchors) {
        element.removeAttribute('id')
        element.removeAttribute('tabindex')
      }
      anchors = nextAnchors
      if (!destination) visited.delete(editor)
      if (target && visited.get(editor) !== hash) {
        visited.set(editor, hash)
        jumpToHeading(editor, target)
      }
    }
    const onLocationChange = () => synchronize()
    window.addEventListener('hashchange', onLocationChange)
    synchronize()
    const unregister = mergeRegister(
      editor.registerRootListener((root) => {
        // A reattached root renders fresh elements, so ids are reapplied even
        // when the outline itself did not change.
        if (root) synchronize(undefined, true)
      }),
      editor.registerUpdateListener(
        ({ editorState, dirtyElements, dirtyLeaves }) => {
          if (dirtyElements.size || dirtyLeaves.size) synchronize(editorState)
        },
      ),
    )
    return () => {
      unregister()
      window.removeEventListener('hashchange', onLocationChange)
      for (const element of anchors) {
        element.removeAttribute('id')
        element.removeAttribute('tabindex')
      }
    }
  }, [editor, ready, documentId])

  return null
}
