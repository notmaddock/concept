import { useId, useRef, useState } from 'react'
import type { PointerEvent } from 'react'
import { toast } from 'sonner'
import { board, inks, pointCount, strokePath } from './sketch'
import type { Point, Sketch, Stroke } from './sketch'
import { clamp, move } from './gesture'
import type { Gesture } from './gesture'

export type Tool = Stroke['kind'] | 'move' | 'eraser'

const strokePathCache = new WeakMap<Stroke, string>()

function cachedStrokePath(stroke: Stroke): string {
  const cached = strokePathCache.get(stroke)
  if (cached !== undefined) return cached
  const path = strokePath(stroke)
  strokePathCache.set(stroke, path)
  return path
}

function position(event: PointerEvent<SVGSVGElement>): Point {
  const box = event.currentTarget.getBoundingClientRect()
  return [
    clamp(
      Math.round(((event.clientX - box.left) * board.width) / box.width),
      0,
      board.width,
    ),
    clamp(
      Math.round(((event.clientY - box.top) * board.height) / box.height),
      0,
      board.height,
    ),
  ]
}

export function SketchBoard({
  sketch,
  tool,
  style,
  commit,
}: {
  sketch: Sketch
  tool: Tool
  style: Pick<Stroke, 'ink' | 'width'>
  commit: (next: Stroke[]) => void
}) {
  const { strokes } = sketch
  const dots = useId()
  const gesture = useRef<Gesture | null>(null)
  const [draft, setDraft] = useState<Stroke[]>(strokes)
  const [active, setActive] = useState(false)
  const remaining = board.points - pointCount(strokes)
  const selecting = tool === 'move' || tool === 'eraser'

  function start(event: PointerEvent<SVGSVGElement>) {
    if (gesture.current || event.button !== 0) return
    const pointer = event.pointerId
    const first = position(event)
    if (tool === 'move' || tool === 'eraser') {
      const element = event.target
      if (!(element instanceof SVGPathElement) || !element.dataset.index) return
      const index = Number(element.dataset.index)
      if (tool === 'eraser') {
        commit(strokes.filter((_, i) => i !== index))
        return
      }
      gesture.current = { first, pointer, index, path: strokes[index] }
    } else {
      if (strokes.length >= board.strokes || remaining < 2) {
        toast.error('Sketch full. Erase a stroke to keep drawing.')
        return
      }
      gesture.current = {
        first,
        pointer,
        path: { ...style, kind: tool, points: [first, first] },
      }
    }
    event.currentTarget.setPointerCapture(pointer)
    update(event)
  }

  function update(event: PointerEvent<SVGSVGElement>, finish = false) {
    const current = gesture.current
    if (!current || current.pointer !== event.pointerId) return
    const point = position(event)
    const path = move(current, point, remaining)
    const next = [...strokes]
    if (current.index === undefined) {
      current.path = path
      next.push(path)
    } else {
      next[current.index] = path
    }
    if (!finish) {
      setDraft(next)
      setActive(true)
      return
    }
    gesture.current = null
    setActive(false)
    if (
      path.kind !== 'pen' &&
      current.first[0] === point[0] &&
      current.first[1] === point[1]
    )
      return
    commit(next)
    if (path.points.length === remaining && current.index === undefined)
      toast('The sketch reached its point limit.')
  }

  function cancel(event: PointerEvent<SVGSVGElement>) {
    if (gesture.current?.pointer !== event.pointerId) return
    gesture.current = null
    setActive(false)
  }

  return (
    <svg
      role="img"
      aria-label="Drawing canvas"
      viewBox={'0 0 ' + board.width + ' ' + board.height}
      className={
        'w-full touch-none rounded-xl bg-[#f7fbfc] select-none ' +
        (tool === 'move' ? 'cursor-move' : 'cursor-crosshair')
      }
      onPointerDown={start}
      onPointerMove={(event) => update(event)}
      onPointerUp={(event) => update(event, true)}
      onPointerCancel={cancel}
      onLostPointerCapture={cancel}
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {sketch.grid && (
        <>
          <defs>
            <pattern
              id={dots}
              width="20"
              height="20"
              patternUnits="userSpaceOnUse"
            >
              <circle cx={10} cy={10} r={1.4} fill="#b6c6cd" />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill={'url(#' + dots + ')'} />
        </>
      )}
      {(active ? draft : strokes).map((path, index) => {
        const d = cachedStrokePath(path)
        return (
          <g key={index}>
            <path
              d={d}
              stroke={inks[path.ink]}
              strokeWidth={path.width}
              pointerEvents="none"
            />
            {selecting && (
              <path
                data-index={index}
                d={d}
                stroke="transparent"
                strokeWidth={Math.max(path.width, 18)}
                pointerEvents="stroke"
              />
            )}
          </g>
        )
      })}
    </svg>
  )
}
