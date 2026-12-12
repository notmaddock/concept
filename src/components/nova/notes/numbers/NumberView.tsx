import { useMemo, useState } from 'react'
import { Input } from '#/components/ui/input'
import { calculate, formatNumber } from './expression'
import { Listen } from './Listen'
import { frame, plotCurve } from './plot'
import type { NumberNote, Plot } from '../note'

function Curve({ note, preview }: { note: Plot; preview: boolean }) {
  const [position, setPosition] = useState(0.5)
  const [a, setA] = useState(note.parameter)
  const adjustable = /\ba\b/.test(note.formula)
  const parameter = preview || !adjustable ? note.parameter : a
  const curve = useMemo(() => {
    try {
      return plotCurve({ ...note, parameter })
    } catch {
      return null
    }
  }, [note, parameter])
  if (!curve) return <code>{note.formula}</code>
  const { x, y, cx, cy } = curve.sample(position)
  const { left, right, top, bottom, width, height } = frame
  // Trigonometric zero crossings often leave a sub-pixel rounding error.
  const displayY =
    Math.abs(y) < (note.ymax - note.ymin) * Number.EPSILON * 8 ? 0 : y
  const probe =
    'x = ' + formatNumber(x, 5) + '   y = ' + formatNumber(displayY, 5)
  return (
    <>
      <div data-plot-legend="">
        <code>y = {note.formula}</code>
        {!preview && (
          <output className="tabular-nums print:hidden">{probe}</output>
        )}
      </div>
      <div
        className="relative"
        onPointerMove={(event) => {
          if (preview || event.pointerType === 'touch') return
          const rect = event.currentTarget.getBoundingClientRect()
          const t =
            (((event.clientX - rect.left) / rect.width) * width - left) /
            (right - left)
          setPosition(Math.max(0, Math.min(1, t)))
        }}
      >
        <img
          className="w-full"
          data-plot=""
          src={curve.url}
          alt={`Graph of y = ${note.formula} from ${note.xmin} to ${note.xmax}`}
        />
        {!preview && (
          <svg
            className="pointer-events-none absolute inset-0 h-full w-full print:hidden"
            viewBox={`0 0 ${width} ${height}`}
            aria-hidden
          >
            <line
              x1={cx}
              x2={cx}
              y1={top}
              y2={bottom}
              stroke="#5b938f"
              strokeDasharray="4 4"
            />
            {cy >= top && cy <= bottom && (
              <circle
                cx={cx}
                cy={cy}
                r={6}
                fill="#006d64"
                stroke="white"
                strokeWidth="2"
              />
            )}
          </svg>
        )}
      </div>
      {!curve.visible && (
        <p className="text-sm text-muted-foreground">
          No curve in this window.
        </p>
      )}
      {!preview && (
        <div className="mt-2 flex flex-wrap items-center gap-x-6 gap-y-1 font-mono text-sm">
          <label className="flex min-w-32 flex-1 items-center gap-3 print:hidden">
            x
            <Input
              aria-label="Trace x"
              type="range"
              min={0}
              max={1000}
              step={1}
              value={Math.round(position * 1000)}
              aria-valuetext={probe}
              onChange={(event) =>
                setPosition(event.target.valueAsNumber / 1000)
              }
              className="h-6 cursor-pointer border-0 bg-transparent p-0 accent-teal-700"
            />
          </label>
          {adjustable && (
            <label className="flex min-w-44 flex-1 items-center gap-3">
              <span className="whitespace-nowrap tabular-nums">
                a = {parameter.toFixed(1)}
              </span>
              <Input
                aria-label="Adjust a"
                type="range"
                min={-5}
                max={5}
                step={0.1}
                value={parameter}
                onChange={(event) => setA(event.target.valueAsNumber)}
                className="h-6 cursor-pointer border-0 bg-transparent p-0 accent-teal-700 print:hidden"
              />
            </label>
          )}
          <Listen
            key={[note.formula, note.xmin, note.xmax, parameter].join(':')}
            curve={curve}
          />
        </div>
      )}
    </>
  )
}

export default function NumberView({
  note,
  preview = false,
}: {
  note: NumberNote
  preview?: boolean
}) {
  if (note.kind === 'plot')
    return <Curve key={note.parameter} note={note} preview={preview} />
  let rows
  try {
    rows = calculate(note.lines)
  } catch {
    return <pre className="whitespace-pre-wrap">{note.lines}</pre>
  }
  return (
    <dl data-calculations="">
      {rows.map(({ line, value }, index) => (
        <div key={index}>
          <dt>{line}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  )
}
