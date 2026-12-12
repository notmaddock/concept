import { inputLimit } from '../limits'
import {
  ArrowUpRightIcon,
  CheckIcon,
  CircleIcon,
  EraserIcon,
  Grid2x2Icon,
  MinusIcon,
  MoveIcon,
  PencilIcon,
  RectangleHorizontalIcon,
  Redo2Icon,
  Undo2Icon,
} from 'lucide-react'
import { useState } from 'react'
import { Button } from '#/components/ui/button'
import { Input } from '#/components/ui/input'
import { Label } from '#/components/ui/label'
import { inks, widths } from './sketch'
import type { Ink, Sketch, Stroke } from './sketch'
import { SketchBoard } from './SketchBoard'
import type { Tool } from './SketchBoard'

const tools = [
  ['pen', 'Pen', PencilIcon],
  ['line', 'Line', MinusIcon],
  ['arrow', 'Arrow', ArrowUpRightIcon],
  ['rectangle', 'Rectangle', RectangleHorizontalIcon],
  ['ellipse', 'Ellipse', CircleIcon],
  ['move', 'Move stroke', MoveIcon],
  ['eraser', 'Erase stroke', EraserIcon],
] as const

export default function SketchFields({
  note,
  change,
}: {
  note: Sketch
  change: (next: Sketch) => void
}) {
  const [tool, select] = useState<Tool>('pen')
  const [ink, setInk] = useState<Ink>('Ink')
  const [width, setWidth] = useState<Stroke['width']>(4)
  const [past, setPast] = useState<Stroke[][]>([])
  const [future, setFuture] = useState<Stroke[][]>([])
  function commit(strokes: Stroke[]) {
    setPast([...past.slice(-39), note.strokes])
    setFuture([])
    change({ ...note, strokes })
  }
  function undo() {
    const previous = past.at(-1)
    if (!previous) return
    setFuture([...future, note.strokes])
    setPast(past.slice(0, -1))
    change({ ...note, strokes: previous })
  }
  function redo() {
    const next = future.at(-1)
    if (!next) return
    setPast([...past, note.strokes])
    setFuture(future.slice(0, -1))
    change({ ...note, strokes: next })
  }

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          role="group"
          aria-label="Drawing tools"
          className="flex flex-wrap gap-1"
        >
          {tools.map(([kind, label, Icon]) => (
            <Button
              type="button"
              key={kind}
              size="icon-sm"
              title={label}
              aria-label={label}
              aria-pressed={tool === kind}
              variant={tool === kind ? 'default' : 'ghost'}
              onClick={() => select(kind)}
            >
              <Icon />
            </Button>
          ))}
        </div>
        <div className="flex gap-1">
          <Button
            type="button"
            size="icon-sm"
            variant={note.grid ? 'secondary' : 'ghost'}
            title="Dot grid"
            aria-label="Dot grid"
            aria-pressed={note.grid}
            onClick={() => change({ ...note, grid: !note.grid })}
          >
            <Grid2x2Icon />
          </Button>
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            title="Undo stroke"
            aria-label="Undo stroke"
            disabled={!past.length}
            onClick={undo}
          >
            <Undo2Icon />
          </Button>
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            title="Redo stroke"
            aria-label="Redo stroke"
            disabled={!future.length}
            onClick={redo}
          >
            <Redo2Icon />
          </Button>
        </div>
      </div>
      <SketchBoard
        sketch={note}
        style={{ ink, width }}
        tool={tool}
        commit={commit}
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="group" aria-label="Ink color" className="flex gap-2">
          {(Object.keys(inks) as Ink[]).map((color) => (
            <Button
              key={color}
              type="button"
              size="icon-sm"
              className="rounded-full text-white hover:ring-2 hover:ring-ring"
              style={{ backgroundColor: inks[color] }}
              title={color}
              aria-label={color}
              aria-pressed={color === ink}
              onClick={() => setInk(color)}
            >
              {color === ink && <CheckIcon />}
            </Button>
          ))}
        </div>
        <div role="group" aria-label="Stroke width" className="flex gap-1">
          {widths.map((value, index) => {
            const label = ['Fine', 'Medium', 'Bold'][index]
            return (
              <Button
                key={value}
                type="button"
                variant={value === width ? 'secondary' : 'ghost'}
                size="icon-sm"
                title={label}
                aria-label={label}
                aria-pressed={value === width}
                onClick={() => setWidth(value)}
              >
                <span
                  className="rounded-full bg-current"
                  style={{ width: value, height: value }}
                />
              </Button>
            )
          })}
        </div>
      </div>
      <Label htmlFor="sketch-description">Alt text</Label>
      <Input
        id="sketch-description"
        maxLength={inputLimit.sketch}
        value={note.description}
        placeholder="Describe the sketch"
        onChange={(event) =>
          change({ ...note, description: event.target.value })
        }
      />
    </>
  )
}
