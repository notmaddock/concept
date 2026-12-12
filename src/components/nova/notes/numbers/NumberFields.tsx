import { inputLimit } from '../limits'
import { Button } from '#/components/ui/button'
import { Input } from '#/components/ui/input'
import { Label } from '#/components/ui/label'
import { Textarea } from '#/components/ui/textarea'
import type { NumberNote } from '../note'
import NumberView from './NumberView'

const bounds = [
  ['xmin', 'X min'],
  ['xmax', 'X max'],
  ['ymin', 'Y min'],
  ['ymax', 'Y max'],
] as const

export function NumberFields({
  note,
  change,
}: {
  note: NumberNote
  change: (next: NumberNote) => void
}) {
  return (
    <>
      <div className="min-w-0 rounded-xl bg-muted/40 p-2">
        <NumberView note={note} preview />
      </div>
      {note.kind === 'calculation' ? (
        <>
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor="calculation">Calculations</Label>
            <Button
              type="button"
              variant="secondary"
              size="xs"
              onClick={() =>
                change({
                  ...note,
                  lines:
                    'width = 8\nheight = 5\narea = width * height\nperimeter = 2 * (width + height)',
                })
              }
            >
              Area &amp; perimeter
            </Button>
          </div>
          <Textarea
            autoFocus
            spellCheck={false}
            id="calculation"
            value={note.lines}
            maxLength={inputLimit.calculation}
            placeholder={'distance = 180\nhours = 3\nspeed = distance / hours'}
            className="max-h-48 min-h-28 font-mono"
            onChange={(event) => change({ ...note, lines: event.target.value })}
          />
        </>
      ) : (
        <>
          <Label htmlFor="expression">y =</Label>
          <Input
            id="expression"
            autoFocus
            spellCheck={false}
            value={note.formula}
            maxLength={inputLimit.plot}
            className="font-mono"
            onChange={(event) =>
              change({ ...note, formula: event.target.value })
            }
          />
          <p className="text-xs text-muted-foreground">
            Use x and optional slider a. Angles are in radians.
          </p>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {bounds.map(([key, label]) => (
              <label key={key} className="grid gap-1">
                {label}
                <Input
                  type="number"
                  value={Number.isFinite(note[key]) ? note[key] : ''}
                  step="any"
                  onChange={(event) =>
                    change({ ...note, [key]: event.target.valueAsNumber })
                  }
                />
              </label>
            ))}
          </div>
          {/\ba\b/.test(note.formula) && (
            <label className="flex items-center gap-3 font-mono tabular-nums">
              <span className="whitespace-nowrap">
                a = {note.parameter.toFixed(1)}
              </span>
              <Input
                type="range"
                aria-label="Initial a"
                value={note.parameter}
                min={-5}
                max={5}
                step={0.1}
                onChange={(event) =>
                  change({ ...note, parameter: event.target.valueAsNumber })
                }
                className="accent-teal-700"
              />
            </label>
          )}
        </>
      )}
    </>
  )
}
