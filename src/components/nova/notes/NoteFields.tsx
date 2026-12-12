import { inputLimit } from './limits'
import { lazy, Suspense } from 'react'
import { NumberFields } from './numbers/NumberFields'
import { TechnicalFields } from './technical/TechnicalFields'
import { CheckIcon } from 'lucide-react'
import { Button } from '#/components/ui/button'
import { useChecklistProgress } from './checklist'
import { Switch } from '#/components/ui/switch'
import { Label } from '#/components/ui/label'
import { Textarea } from '#/components/ui/textarea'
import { Input } from '#/components/ui/input'
import { colors, dateFormats } from './note'
import type { Note } from './note'
import { InlineLabel } from './NoteView'

const SketchFields = lazy(() => import('./sketch/SketchFields'))

function ColorPicker({
  value,
  select,
}: {
  value: (typeof colors)[number]
  select: (color: (typeof colors)[number]) => void
}) {
  return (
    <div role="group" aria-label="Color" className="flex gap-2">
      {colors.map((color) => (
        <Button
          key={color}
          type="button"
          size="icon-sm"
          className="rounded-full bg-(--note-accent) text-white hover:bg-(--note-accent) hover:ring-2 hover:ring-ring/40"
          data-note-color={color}
          aria-label={color}
          title={color}
          aria-pressed={color === value}
          onClick={() => select(color)}
        >
          {color === value && <CheckIcon />}
        </Button>
      ))}
    </div>
  )
}

export function NoteFields({
  note,
  change,
}: {
  note: Note
  change: (next: Note) => void
}) {
  const automatic = note.kind === 'progress' && note.checklist
  const percent = useChecklistProgress(Boolean(automatic))
  switch (note.kind) {
    case 'sketch':
      return (
        <Suspense fallback={null}>
          <SketchFields note={note} change={change} />
        </Suspense>
      )
    case 'plot':
    case 'calculation':
      return <NumberFields note={note} change={change} />
    case 'diagram':
    case 'equation':
    case 'inline-equation':
      return <TechnicalFields note={note} change={change} />
    case 'details':
    case 'flashcard': {
      const card = note.kind === 'flashcard'
      return (
        <>
          <Label htmlFor="note-title">{card ? 'Question' : 'Summary'}</Label>
          <Input
            id="note-title"
            autoFocus
            maxLength={240}
            value={note.title}
            onChange={(event) => change({ ...note, title: event.target.value })}
          />
          <Label htmlFor="note-body">{card ? 'Answer' : 'Content'}</Label>
          <Textarea
            id="note-body"
            maxLength={inputLimit[note.kind]}
            className="max-h-[35dvh] min-h-28"
            value={note.body}
            onChange={(event) => change({ ...note, body: event.target.value })}
          />
        </>
      )
    }
    case 'date':
      return (
        <>
          <Label htmlFor="note-date">Date</Label>
          <Input
            id="note-date"
            type="date"
            min="0001-01-01"
            max="9999-12-31"
            value={note.date}
            onChange={(event) => change({ ...note, date: event.target.value })}
          />
          <div role="group" className="grid gap-1" aria-label="Date format">
            {dateFormats.map((format) => (
              <Button
                type="button"
                key={format}
                variant={format === note.format ? 'secondary' : 'ghost'}
                className="justify-between"
                aria-pressed={note.format === format}
                onClick={() => change({ ...note, format })}
              >
                {format}
                {note.date.length === 10 && (
                  <InlineLabel note={{ ...note, format }} />
                )}
              </Button>
            ))}
          </div>
        </>
      )
    case 'status':
    case 'progress':
      return (
        <>
          <div className="grid min-h-14 place-items-center rounded-xl bg-muted/50">
            {note.kind !== 'progress' || Number.isFinite(note.value) ? (
              <InlineLabel
                note={automatic ? { ...note, value: percent } : note}
              />
            ) : null}
          </div>
          {note.kind === 'status' ? (
            <>
              <Label htmlFor="note-label">Label</Label>
              <Input
                id="note-label"
                autoFocus
                onFocus={(event) => event.target.select()}
                maxLength={inputLimit.status}
                value={note.label}
                onChange={(event) =>
                  change({ ...note, label: event.target.value })
                }
              />
            </>
          ) : (
            <>
              <div className="flex items-center justify-between gap-3">
                <Label htmlFor="note-checklist">
                  Follow document checklist
                </Label>
                <Switch
                  id="note-checklist"
                  checked={Boolean(note.checklist)}
                  onCheckedChange={(checklist) =>
                    change({
                      ...note,
                      checklist,
                      value: checklist ? 0 : percent,
                    })
                  }
                />
              </div>
              {!automatic && (
                <>
                  <Label htmlFor="note-value">Percentage</Label>
                  <Input
                    id="note-value"
                    autoFocus
                    type="number"
                    min={0}
                    max={100}
                    step={1}
                    value={Number.isNaN(note.value) ? '' : note.value}
                    onChange={(event) =>
                      change({ ...note, value: event.target.valueAsNumber })
                    }
                  />
                </>
              )}
            </>
          )}
          <ColorPicker
            value={note.color}
            select={(color) => change({ ...note, color })}
          />
        </>
      )
  }
}
