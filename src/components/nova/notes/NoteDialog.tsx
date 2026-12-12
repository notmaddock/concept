import { useState } from 'react'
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
        className="max-h-[90dvh] overflow-y-auto"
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
                note.kind === 'progress'
                  ? 'Enter a whole percentage from 0 to 100.'
                  : 'Complete all fields before saving.',
              )
              return
            }
            save(result)
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
              event.preventDefault()
              event.currentTarget.requestSubmit()
            }
          }}
        >
          <NoteFields note={note} change={change} />
          <DialogFooter className="mt-3">
            {editing && (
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
            <Button type="submit">{editing ? 'Save' : 'Insert'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
