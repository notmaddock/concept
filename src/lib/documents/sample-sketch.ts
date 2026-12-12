import type {
  Ink,
  Point,
  Sketch,
  Stroke,
} from '#/components/nova/notes/sketch/sketch'

export function equipmentSketch(): Sketch {
  const strokes: Stroke[] = []
  function draw(
    kind: Stroke['kind'],
    ink: Ink,
    width: Stroke['width'],
    ...points: Point[]
  ) {
    strokes.push({ kind, ink, width, points })
  }

  draw(
    'pen',
    'Ink',
    8,
    [188, 258],
    [183, 296],
    [119, 317],
    [119, 325],
    [271, 325],
    [271, 317],
    [207, 296],
    [202, 258],
  )
  draw('ellipse', 'Ink', 8, [85, 38], [305, 258])
  draw('ellipse', 'Blue', 4, [98, 51], [292, 245])
  const radial = (angle: number, radius: number): Point => [
    Math.round(195 + radius * Math.cos(angle)),
    Math.round(148 + radius * Math.sin(angle)),
  ]
  for (let blade = 0; blade < 3; blade++) {
    const angle = (blade * 2 * Math.PI) / 3 - 0.3
    draw(
      'pen',
      'Teal',
      8,
      radial(angle, 18),
      radial(angle - 0.16, 40),
      radial(angle - 0.08, 67),
      radial(angle + 0.09, 82),
      radial(angle + 0.37, 82),
      radial(angle + 0.61, 61),
      radial(angle + 0.72, 38),
      radial(angle + 0.6, 18),
    )
  }
  draw('ellipse', 'Ink', 8, [177, 130], [213, 166])

  draw('line', 'Ink', 8, [637, 105], [697, 35])
  draw('rectangle', 'Ink', 8, [480, 105], [715, 259])
  draw('rectangle', 'Blue', 4, [496, 126], [638, 232])
  const signal: Point[] = Array.from({ length: 125 }, (_, i) => {
    const phase = (i / 124) * 6 * Math.PI
    return [
      505 + i,
      Math.round(179 - 35 * Math.sin(phase) - 6 * Math.sin(3 * phase)),
    ]
  })
  draw('pen', 'Teal', 4, ...signal)
  draw('ellipse', 'Ink', 4, [660, 132], [694, 166])
  draw('line', 'Ink', 4, [677, 149], [688, 138])
  draw('ellipse', 'Rose', 8, [670, 193], [684, 207])
  draw('line', 'Ink', 4, [661, 230], [693, 230])

  draw('arrow', 'Amber', 8, [341, 149], [444, 149])
  draw('arrow', 'Amber', 4, [359, 180], [420, 180])
  draw('pen', 'Violet', 4, [194, 327], [194, 342], [215, 352], [345, 352])
  draw('pen', 'Violet', 4, [613, 261], [613, 332], [593, 352], [455, 352])
  draw('rectangle', 'Ink', 8, [345, 331], [455, 373])
  for (const x of [364, 375, 422, 433])
    draw('line', 'Ink', 4, [x, 347], [x, 357])
  return {
    kind: 'sketch',
    grid: true,
    strokes,
    description:
      'A desk fan and a radio receiver share a power strip. Arrows point from the fan to the receiver.',
  }
}
