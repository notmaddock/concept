import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext'
import { useLexicalEditable } from '@lexical/react/useLexicalEditable'
import { useLexicalNodeSelection } from '@lexical/react/useLexicalNodeSelection'
import type { NodeKey } from 'lexical'
import {
  CalendarDaysIcon,
  Maximize2Icon,
  ChevronRightIcon,
  PencilIcon,
  LayersIcon,
} from 'lucide-react'
import { lazy, Suspense, useId, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '#/components/ui/button'
import { sketchImage } from './sketch/sketch'
import { useChecklistProgress } from './checklist'
import { noteOptions, OPEN_NOTE_COMMAND, STUDY_CARDS_COMMAND } from './commands'
import { inlineNote, noteText } from './note'
import type { Note } from './note'

const FigureDialog = lazy(() => import('./FigureDialog'))
const NumberView = lazy(() => import('./numbers/NumberView'))
const TechnicalView = lazy(() => import('./technical/TechnicalView'))

export function InlineLabel({
  note,
}: {
  note: Extract<Note, { kind: 'status' | 'date' | 'progress' }>
}) {
  return (
    <span
      data-note-kind={note.kind}
      data-note-color={'color' in note ? note.color : undefined}
    >
      {note.kind === 'date' ? (
        <>
          <CalendarDaysIcon aria-hidden className="size-3.5 shrink-0" />
          <time dateTime={note.date}>{noteText(note)}</time>
        </>
      ) : (
        <>
          {note.kind === 'progress' && (
            <progress aria-label="Progress" max={100} value={note.value} />
          )}
          {noteText(note)}
        </>
      )}
    </span>
  )
}

function Fold({
  note,
}: {
  note: Extract<Note, { kind: 'flashcard' | 'details' }>
}) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const card = note.kind === 'flashcard'
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        aria-expanded={open}
        aria-controls={id}
        className="h-auto w-full justify-start gap-2 rounded-lg px-0 py-0 text-left whitespace-normal hover:bg-transparent"
        onClick={() => setOpen(!open)}
      >
        {!card && (
          <ChevronRightIcon aria-hidden className={open ? 'rotate-90' : ''} />
        )}
        <span className="min-w-0 flex-1 text-base font-semibold whitespace-pre-wrap">
          {note.title}
        </span>
        {card && (
          <span className="font-sans text-xs text-muted-foreground print:hidden">
            {open ? 'Hide' : 'Reveal'}
          </span>
        )}
      </Button>
      <div data-note-body="" id={id} data-collapsed={!open || undefined}>
        {note.body}
      </div>
    </>
  )
}

function ExpandFigure({ nodeKey, title }: { nodeKey: NodeKey; title: string }) {
  const [editor] = useLexicalComposerContext()
  const [figure, setFigure] = useState<{ src: string; alt: string } | null>(
    null,
  )
  const label = 'Expand ' + title.toLowerCase()

  function expand() {
    const image = editor
      .getElementByKey(nodeKey)
      ?.querySelector<HTMLImageElement>(
        'img[data-diagram],img[data-plot],img[data-sketch]',
      )
    if (!image) {
      toast.error('Wait for the figure to render or check its source.')
      return
    }
    setFigure({ src: image.src, alt: image.alt })
  }

  return (
    <>
      <Button
        type="button"
        size="icon-xs"
        variant="ghost"
        onClick={expand}
        aria-label={label}
        title={label}
      >
        <Maximize2Icon />
      </Button>
      {figure && (
        <Suspense fallback={null}>
          <FigureDialog
            {...figure}
            title={title}
            close={() => setFigure(null)}
          />
        </Suspense>
      )}
    </>
  )
}

export function NoteView({
  nodeKey,
  note: stored,
}: {
  nodeKey: NodeKey
  note: Note
}) {
  const automatic = stored.kind === 'progress' && stored.checklist
  const percent = useChecklistProgress(Boolean(automatic))
  const note = automatic ? { ...stored, value: percent } : stored
  const [editor] = useLexicalComposerContext()
  const editable = useLexicalEditable()
  const [selected] = useLexicalNodeSelection(nodeKey)
  const edit = () =>
    editor.dispatchCommand(OPEN_NOTE_COMMAND, { key: nodeKey, kind: note.kind })
  const label = 'Edit ' + noteOptions[note.kind].label.toLowerCase()
  const preview =
    'source' in note ? (
      <Suspense fallback={<code>{note.source}</code>}>
        <TechnicalView note={note} />
      </Suspense>
    ) : null
  if (inlineNote(note)) {
    const value =
      note.kind === 'inline-equation' ? (
        <span data-note-kind={note.kind}>{preview}</span>
      ) : (
        <InlineLabel note={note} />
      )
    if (!editable) return value
    return (
      <Button
        variant="ghost"
        type="button"
        size="xs"
        title={automatic ? 'Edit checklist progress' : label}
        aria-label={label + ', ' + noteText(note)}
        data-note-selected={selected || undefined}
        className="inline h-auto max-w-full rounded-md p-0 align-baseline font-inherit whitespace-normal hover:bg-transparent"
        onClick={edit}
      >
        {value}
      </Button>
    )
  }
  return (
    <figure
      contentEditable={false}
      data-note-kind={note.kind}
      data-note-selected={selected || undefined}
      className="group/note relative"
      onDoubleClick={(event) => {
        if (
          editable &&
          event.target instanceof Element &&
          event.target.closest('img, [role=math]')
        )
          edit()
      }}
    >
      <div
        data-note-tools=""
        className="absolute end-1 top-1 z-1 flex items-center gap-1 rounded-lg bg-popover text-popover-foreground opacity-0 shadow-sm transition-opacity group-hover/note:opacity-100 focus-within:opacity-100 max-sm:opacity-100 pointer-coarse:opacity-100 print:hidden"
      >
        {(note.kind === 'plot' ||
          note.kind === 'diagram' ||
          note.kind === 'sketch') && (
          <ExpandFigure
            nodeKey={nodeKey}
            title={noteOptions[note.kind].label}
          />
        )}
        {note.kind === 'flashcard' && (
          <Button
            type="button"
            size="xs"
            variant="ghost"
            className="font-sans"
            onClick={() =>
              editor.dispatchCommand(STUDY_CARDS_COMMAND, undefined)
            }
          >
            <LayersIcon />
            Study cards
          </Button>
        )}
        {editable && (
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            onClick={edit}
            aria-label={label}
            title={label}
          >
            <PencilIcon />
          </Button>
        )}
      </div>
      {'source' in note ? (
        preview
      ) : note.kind === 'sketch' ? (
        <img
          data-sketch=""
          alt={note.description || 'Sketch'}
          src={sketchImage(note)}
        />
      ) : note.kind === 'plot' || note.kind === 'calculation' ? (
        <Suspense fallback={<code>{noteText(note)}</code>}>
          <NumberView note={note} />
        </Suspense>
      ) : (
        <Fold note={note} />
      )}
    </figure>
  )
}
