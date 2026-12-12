import { inputLimit } from './limits'
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext'
import {
  $getNodeByKey,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  $isDecoratorNode,
  COMMAND_PRIORITY_EDITOR,
  mergeRegister,
} from 'lexical'
import { $dfs } from '@lexical/utils'
import { $isCodeNode } from '@lexical/code'
import { lazy, Suspense, useEffect, useState } from 'react'
import { toast } from 'sonner'
import {
  captureSelectionBookmark,
  restoreSelectionBookmark,
} from '../utils/bookmark'
import type { SelectionBookmark } from '../utils/bookmark'
import { $insertBlocks } from '../utils/insert-blocks'
import { updateDocumentEdit } from '../document-edit'
import { OPEN_NOTE_COMMAND, STUDY_CARDS_COMMAND } from './commands'
import { initialNote } from './note'
import type { Flashcard, Note } from './note'
import { $createNoteNode, NoteNode } from './NoteNode'

const NoteDialog = lazy(() => import('./NoteDialog'))
const StudyDialog = lazy(() => import('./StudyDialog'))

type Target =
  | { key: string; initial: Note }
  | { bookmark: SelectionBookmark; initial: Note }

function $applyNote(target: Target, note: Note | null) {
  if ('key' in target) {
    const node = $getNodeByKey(target.key)
    if (
      !(node instanceof NoteNode) ||
      !node.isAttached() ||
      node.getNote() !== target.initial
    ) {
      throw new Error(
        'This item changed while you were editing. Reopen it to see the latest version.',
      )
    }
    if (note) node.setNote(note)
    else {
      node.selectNext(0, 0)
      node.remove()
    }
    return
  }
  if (!note) return
  restoreSelectionBookmark(target.bookmark)
  const selection = $getSelection()
  if (!$isRangeSelection(selection))
    throw new Error('Choose a text position first.')
  if (!selection.isCollapsed() && !inputLimit[note.kind]) {
    // These labels do not consume text. Preserve the passage and insert after it.
    const end = selection.isBackward() ? selection.anchor : selection.focus
    selection.anchor.set(end.key, end.offset, end.type)
    selection.focus.set(end.key, end.offset, end.type)
  }
  const node = $createNoteNode(note)
  if (node.isInline()) selection.insertNodes([node])
  else $insertBlocks([node])
}

export function NotesPlugin() {
  const [editor] = useLexicalComposerContext()
  const [target, setTarget] = useState<Target | null>(null)
  const [cards, setCards] = useState<Flashcard[] | null>(null)

  useEffect(
    () =>
      mergeRegister(
        editor.registerEditableListener((editable) => {
          if (!editable) setTarget(null)
        }),
        editor.registerCommand(
          OPEN_NOTE_COMMAND,
          ({ key, kind }) => {
            if (!editor.isEditable()) return false
            if (key) {
              const node = $getNodeByKey(key)
              const initial = node instanceof NoteNode ? node.getNote() : null
              if (initial) setTarget({ key, initial })
              return true
            }
            const selection = $getSelection() ?? $getRoot().selectEnd()
            if (
              !$isRangeSelection(selection) ||
              selection
                .getNodes()
                .some(
                  (node) => $isCodeNode(node) || $isCodeNode(node.getParent()),
                )
            ) {
              toast.error('Choose a text position outside a code block.')
              return true
            }
            if (
              !selection.isCollapsed() &&
              selection.getNodes().some($isDecoratorNode)
            ) {
              toast.error('Select just the text to convert.')
              return true
            }
            const limit = inputLimit[kind]
            const text = limit ? selection.getTextContent() : ''
            if (text.length > limit) {
              toast.error(
                `Select up to ${limit.toLocaleString()} characters to convert.`,
              )
              return true
            }
            if (
              ['inline-equation', 'status', 'plot', 'sketch'].includes(kind) &&
              /[\r\n]/.test(text)
            ) {
              toast.error('Select a single line of text to convert.')
              return true
            }
            const bookmark = captureSelectionBookmark(editor)
            if (bookmark)
              setTarget({
                bookmark,
                initial: initialNote(kind, text),
              })
            return true
          },
          COMMAND_PRIORITY_EDITOR,
        ),
        editor.registerCommand(
          STUDY_CARDS_COMMAND,
          () => {
            const deck: Flashcard[] = []
            for (const { node } of $dfs()) {
              if (!(node instanceof NoteNode)) continue
              const note = node.getNote()
              if (note?.kind === 'flashcard') deck.push(note)
            }
            if (deck.length) setCards(deck)
            else toast('Add a flashcard with /flashcard to start studying.')
            return true
          },
          COMMAND_PRIORITY_EDITOR,
        ),
      ),
    [editor],
  )

  const close = () => {
    setTarget(null)
    setCards(null)
    editor.focus()
  }

  function save(note: Note | null) {
    if (!target || !editor.isEditable()) return
    updateDocumentEdit(editor, () => {
      try {
        $applyNote(target, note)
      } catch (error) {
        toast.error(
          error instanceof Error ? error.message : 'Could not save this item.',
        )
        return
      }
      close()
    })
  }
  return (
    <Suspense fallback={null}>
      {target && (
        <NoteDialog
          initial={target.initial}
          editing={'key' in target}
          save={save}
          close={close}
        />
      )}
      {cards && <StudyDialog cards={cards} close={close} />}
    </Suspense>
  )
}
