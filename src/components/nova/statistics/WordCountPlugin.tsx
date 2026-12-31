import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext'
import { $isTableSelection } from '@lexical/table'
import {
  $getRoot,
  $getSelection,
  $isRangeSelection,
  COMMAND_PRIORITY_EDITOR,
} from 'lexical'
import { XIcon } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Button } from '#/components/ui/button'
import { countDocumentText } from '#/lib/documents/text-statistics'
import { TOGGLE_WORD_COUNT_COMMAND } from './commands'

type TextStatistics = ReturnType<typeof countDocumentText>

function $readSelectionStatistics(): TextStatistics | null {
  const selection = $getSelection()
  if (
    !$isTableSelection(selection) &&
    !($isRangeSelection(selection) && !selection.isCollapsed())
  )
    return null
  const text = selection.getTextContent()
  return text ? countDocumentText(text) : null
}

function $readDocumentStatistics(): TextStatistics {
  return countDocumentText($getRoot().getTextContent())
}

type Statistics = {
  document: TextStatistics
  selection: TextStatistics | null
}

function $readStatistics(): Statistics {
  return {
    document: $readDocumentStatistics(),
    selection: $readSelectionStatistics(),
  }
}

function WordCount({ close }: { close: () => void }) {
  const [editor] = useLexicalComposerContext()
  const title = useId()
  const [statistics, setStatistics] = useState<Statistics>(() =>
    editor.getEditorState().read($readStatistics),
  )
  // Counting the whole document is the expensive part of a refresh, so it is
  // only redone when the text changed and the document is what is on screen.
  const documentStale = useRef(false)

  useEffect(() => {
    return editor.registerUpdateListener(
      ({ editorState, prevEditorState, dirtyElements, dirtyLeaves }) => {
        if (editorState === prevEditorState) return
        if (dirtyElements.size || dirtyLeaves.size) documentStale.current = true
        const next = editorState.read((): Partial<Statistics> => {
          const selection = $readSelectionStatistics()
          if (selection || !documentStale.current) return { selection }
          documentStale.current = false
          return { document: $readDocumentStatistics(), selection }
        })
        setStatistics((current) => ({
          document: next.document ?? current.document,
          selection: next.selection ?? null,
        }))
      },
    )
  }, [editor])

  const counts = statistics.selection ?? statistics.document
  const rows = [
    ['Words', counts.words],
    ['Characters', counts.characters],
    ['Characters excluding spaces', counts.charactersWithoutSpaces],
  ] as const

  return createPortal(
    <section
      role="dialog"
      aria-labelledby={title}
      className="fixed bottom-4 right-4 z-40 w-72 max-w-[calc(100vw-2rem)] rounded-lg border bg-popover p-4 text-popover-foreground shadow-lg print:hidden"
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.stopPropagation()
        close()
        editor.focus()
      }}
    >
      <div className="flex items-center justify-between gap-3">
        <h2 id={title} className="font-semibold">
          Word count
        </h2>
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          aria-label="Close word count"
          onClick={() => {
            close()
            editor.focus()
          }}
        >
          <XIcon />
        </Button>
      </div>
      <p className="mb-2 text-sm text-muted-foreground">
        {statistics.selection ? 'Selection' : 'Entire document'}
      </p>
      <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm">
        {rows.map(([label, count]) => (
          <div key={label} className="contents">
            <dt>{label}</dt>
            <dd className="text-right tabular-nums">
              {count.toLocaleString()}
            </dd>
          </div>
        ))}
      </dl>
    </section>,
    document.body,
  )
}

export function WordCountPlugin() {
  const [editor] = useLexicalComposerContext()
  const [open, setOpen] = useState(false)

  useEffect(
    () =>
      editor.registerCommand(
        TOGGLE_WORD_COUNT_COMMAND,
        () => {
          setOpen((current) => !current)
          return true
        },
        COMMAND_PRIORITY_EDITOR,
      ),
    [editor],
  )

  return open ? <WordCount close={() => setOpen(false)} /> : null
}
