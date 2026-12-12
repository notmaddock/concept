import { board } from './sketch'
import type { Point, Stroke } from './sketch'

export type Gesture = {
  first: Point
  pointer: number
  path: Stroke
  index?: number
}

export function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value))
}

function translate(points: Point[], origin: Point, next: Point): Point[] {
  const x = points.map((p) => p[0])
  const y = points.map((p) => p[1])
  const dx = clamp(
    next[0] - origin[0],
    -Math.min(...x),
    board.width - Math.max(...x),
  )
  const dy = clamp(
    next[1] - origin[1],
    -Math.min(...y),
    board.height - Math.max(...y),
  )
  return points.map(([u, v]) => [u + dx, v + dy])
}

export function move(
  gesture: Gesture,
  point: Point,
  remaining: number,
): Stroke {
  const { path, first, index } = gesture
  if (index !== undefined)
    return { ...path, points: translate(path.points, first, point) }
  if (path.kind !== 'pen') return { ...path, points: [first, point] }
  const points = path.points
  const [x, y] = points[points.length - 1]
  if (Math.hypot(x - point[0], y - point[1]) < 2 || points.length >= remaining)
    return path
  return { ...path, points: [...points, point] }
}
