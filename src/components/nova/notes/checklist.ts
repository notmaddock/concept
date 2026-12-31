import { $isListNode, ListItemNode, ListNode } from '@lexical/list'
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext'
import {
  $nodesOfType,
  INTERNAL_getActiveEditorState,
  mergeRegister,
} from 'lexical'
import type { EditorState } from 'lexical'
import { useCallback, useSyncExternalStore } from 'react'
import type { Note } from './note'

const checklistPercentCache = new WeakMap<EditorState, number>()

function $checklistPercent() {
  let total = 0
  let done = 0
  for (const item of $nodesOfType(ListItemNode)) {
    const checked = item.getChecked()
    // Lexical wraps each indented sublist in an extra, non-interactive item.
    if (checked === undefined || $isListNode(item.getFirstChild())) continue
    total++
    if (checked) done++
  }
  return total ? Math.round((done / total) * 100) : 0
}

function $cachedChecklistPercent() {
  const editorState = INTERNAL_getActiveEditorState()
  if (editorState === null) return $checklistPercent()
  const cached = checklistPercentCache.get(editorState)
  if (cached !== undefined) return cached
  const percent = $checklistPercent()
  checklistPercentCache.set(editorState, percent)
  return percent
}

export function $displayNote(note: Note | null) {
  return note?.kind === 'progress' && note.checklist
    ? { ...note, value: $cachedChecklistPercent() }
    : note
}

// Reading a checklist must never create a second edit or a separate undo step.
export function useChecklistProgress(enabled: boolean) {
  const [editor] = useLexicalComposerContext()
  const subscribe = useCallback(
    (notify: () => void) => {
      if (!enabled) return () => {}
      return mergeRegister(
        editor.registerMutationListener(ListItemNode, notify),
        editor.registerMutationListener(ListNode, notify),
      )
    },
    [editor, enabled],
  )
  return useSyncExternalStore(
    subscribe,
    () => {
      if (!enabled) return 0
      const editorState = editor.getEditorState()
      const cached = checklistPercentCache.get(editorState)
      if (cached !== undefined) return cached
      const percent = editorState.read($checklistPercent)
      checklistPercentCache.set(editorState, percent)
      return percent
    },
    () => 0,
  )
}
