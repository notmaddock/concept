import { calculate } from './numbers/expression'
import { plotCurve } from './numbers/plot'
import { validateSource } from './technical/technical-export'
import { useState, useEffect, useRef } from 'react'
import { Trash2Icon } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '#/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '#/components/ui/dialog'
import { noteOptions } from './commands'
import { parseNote } from './note'
import type { Note } from './note'
import { NoteFields } from './NoteFields'

export default function NoteDialog({
  initial,
  editing,
  save,
  close,
}: {
  initial: Note
  editing: boolean
  save: (note: Note | null) => void
  close: () => void
}) {
  const [checking, setChecking] = useState(false)
  const alive = useRef(false)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  const [note, change] = useState(initial)
  const { label, icon: Icon } = noteOptions[note.kind]
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <DialogContent
        finalFocus={false}
        className={
          note.kind === 'sketch'
            ? 'max-h-[94dvh] gap-3 overflow-y-auto p-4 sm:max-w-3xl'
            : 'source' in note ||
                note.kind === 'plot' ||
                note.kind === 'calculation'
              ? 'max-h-[90dvh] overflow-y-auto sm:max-w-xl'
              : 'max-h-[90dvh] overflow-y-auto'
        }
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Icon className="size-4" />
            {editing ? 'Edit' : 'Insert'} {label.toLowerCase()}
          </DialogTitle>
        </DialogHeader>
        <form
          noValidate
          className="grid min-w-0 gap-3"
          onSubmit={(event) => {
            event.preventDefault()
            const result = parseNote(note)
            if (!result) {
              toast.error(
                note.kind === 'sketch'
                  ? 'Draw something before saving.'
                  : note.kind === 'progress'
                    ? 'Enter a whole percentage from 0 to 100.'
                    : 'Complete all fields before saving.',
              )
              return
            }
            if (checking) return
            try {
              if (result.kind === 'calculation') calculate(result.lines)
              if (result.kind === 'plot' && !plotCurve(result).visible)
                throw new Error('Choose a range that shows the curve.')
            } catch (error) {
              toast.error(
                error instanceof Error ? error.message : 'Invalid expression.',
              )
              return
            }
            if (!('source' in result)) {
              save(result)
              return
            }
            setChecking(true)
            void validateSource(result)
              .then(() => {
                if (alive.current) save(result)
              })
              .catch((error: unknown) => {
                if (alive.current)
                  toast.error(
                    error instanceof Error
                      ? error.message
                      : 'Check the source and try again.',
                  )
              })
              .finally(() => {
                if (alive.current) setChecking(false)
              })
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
              event.preventDefault()
              event.currentTarget.requestSubmit()
            }
          }}
        >
          <fieldset disabled={checking} className="grid min-w-0 gap-3">
            <NoteFields note={note} change={change} />
          </fieldset>
          <DialogFooter className="mt-3">
            {editing && !checking && (
              <Button
                type="button"
                variant="ghost"
                className="sm:mr-auto"
                onClick={() => save(null)}
              >
                <Trash2Icon />
                Remove
              </Button>
            )}
            <Button type="button" variant="outline" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" disabled={checking}>
              {editing ? 'Save' : 'Insert'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
