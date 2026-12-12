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

async function validateInput(draft: Note) {
  const note = parseNote(draft)
  if (!note) {
    if (draft.kind === 'sketch')
      throw new Error('Draw something before saving.')
    if (draft.kind === 'progress')
      throw new Error('Enter a whole percentage from 0 to 100.')
    if (draft.kind === 'plot')
      throw new Error(
        'Enter a formula and bounds between −1,000,000 and 1,000,000.',
      )
    if (draft.kind === 'inline-equation' && /[\r\n]/.test(draft.source))
      throw new Error('Use a single line for an inline equation.')
    throw new Error('Complete all fields before saving.')
  }
  if (note.kind === 'calculation') calculate(note.lines)
  if (note.kind === 'plot' && !plotCurve(note).visible)
    throw new Error('Choose a range that shows the curve.')
  if ('source' in note) await validateSource(note)
  return note
}

function dialogSize(note: Note) {
  if (note.kind === 'sketch')
    return 'max-h-[94dvh] gap-3 overflow-y-auto p-4 sm:max-w-3xl'
  if ('source' in note || note.kind === 'plot' || note.kind === 'calculation')
    return 'max-h-[90dvh] overflow-y-auto sm:max-w-xl'
  return 'max-h-[90dvh] overflow-y-auto'
}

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

  async function submit() {
    if (checking) return
    setChecking(true)
    try {
      const result = await validateInput(note)
      if (alive.current) save(result)
    } catch (error) {
      if (alive.current)
        toast.error(
          error instanceof Error
            ? error.message
            : 'Check the input and try again.',
        )
    } finally {
      if (alive.current) setChecking(false)
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <DialogContent finalFocus={false} className={dialogSize(note)}>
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
            void submit()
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
