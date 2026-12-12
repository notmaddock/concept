import { inputLimit } from '../limits'
import { z } from 'zod'

export const board = { width: 800, height: 400, strokes: 128, points: 3600 }
export const inks = {
  Ink: '#253954',
  Teal: '#087568',
  Blue: '#2870d4',
  Violet: '#8156c5',
  Rose: '#cd4162',
  Amber: '#c2740b',
} as const
export type Ink = keyof typeof inks

export const widths = [4, 8, 14] as const
const point = z.tuple([
  z.number().int().min(0).max(board.width),
  z.number().int().min(0).max(board.height),
])

const stroke = z
  .object({
    kind: z.enum(['pen', 'line', 'arrow', 'rectangle', 'ellipse']),
    ink: z.enum(Object.keys(inks) as Ink[]),
    width: z.union(widths.map((value) => z.literal(value))),
    points: z.array(point).min(2).max(board.points),
  })
  .refine((path) => path.kind === 'pen' || path.points.length === 2)

export const sketchSchema = z.object({
  kind: z.literal('sketch'),
  description: z.string().trim().max(inputLimit.sketch),
  grid: z.boolean(),
  strokes: z
    .array(stroke)
    .min(1)
    .max(board.strokes)
    .refine((strokes) => pointCount(strokes) <= board.points),
})

export type Sketch = z.infer<typeof sketchSchema>
export type Stroke = z.infer<typeof stroke>
export type Point = z.infer<typeof point>

export function pointCount(strokes: Stroke[]) {
  return strokes.reduce((total, path) => total + path.points.length, 0)
}

export function strokePath({ points, kind, width }: Stroke) {
  const [x, y] = points[0]
  const [u, v] = points[points.length - 1]
  const start = `M${x} ${y}`
  if (kind === 'pen') return `${start}L${points.slice(1).join(' ')}`
  if (kind === 'rectangle') return `${start}H${u}V${v}H${x}Z`
  if (kind === 'ellipse') {
    const cx = (x + u) / 2
    const arc = `A${Math.abs(x - u) / 2} ${Math.abs(y - v) / 2} 0 1 0 ${cx}`
    return `M${cx} ${y}${arc} ${v}${arc} ${y}`
  }
  const line = `${start}L${u} ${v}`
  if (kind === 'line') return line
  const angle = Math.atan2(v - y, u - x)
  const length = Math.min(Math.hypot(v - y, u - x) / 2, width * 3 + 8)
  const tip = (offset: number) =>
    [
      Math.round(u - length * Math.cos(angle + offset)),
      Math.round(v - length * Math.sin(angle + offset)),
    ].join(' ')
  return `${line}M${tip(-0.5)}L${u} ${v}L${tip(0.5)}`
}

export function sketchImage(sketch: Sketch) {
  const { width, height } = board
  const grid = sketch.grid
    ? '<defs><pattern id="dots" width="20" height="20" patternUnits="userSpaceOnUse"><circle cx="10" cy="10" r="1.4" fill="#b6c6cd"/></pattern></defs><rect width="100%" height="100%" fill="url(#dots)"/>'
    : ''
  const paths = sketch.strokes.map(
    (path) =>
      `<path d="${strokePath(path)}" stroke="${inks[path.ink]}" stroke-width="${path.width}"/>`,
  )
  // The author's description belongs in alt text, outside the SVG.
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <rect width="100%" height="100%" fill="#f7fbfc"/>
    ${grid}
    <g fill="none" stroke-linecap="round" stroke-linejoin="round">${paths.join('')}</g>
  </svg>`
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
}
