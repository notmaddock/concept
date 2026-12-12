import { expect, it } from 'vitest'
import { calculate, expression } from './expression'
import { plotCurve } from './plot'
import type { Plot } from '../note'
import { exportNote, readNoteElement } from '../note-html'

const plot: Plot = {
  kind: 'plot',
  xmin: -4,
  xmax: 4,
  ymin: -4,
  ymax: 4,
  parameter: 2,
  formula: 'a * sin(x)',
}

it('keeps arithmetic precedence, right associative powers, unary signs and variable precision', () => {
  expect(expression('2 + 3 * 2 ^ 3 ^ 2')(0, 0)).toBe(1538)
  expect(expression('-2^2+2^-1')(0, 0)).toBe(-3.5)
  expect(expression('a * cos(pi) + sqrt(abs(x))')(-9, 2)).toBe(1)
  const rows = calculate(
    'distance = 100\ntime = 3\nspeed = distance / time\nspeed * time',
  )
  expect(rows.map((row) => row.value)).toEqual([
    '100',
    '3',
    '33.33333333',
    '100',
  ])
})
it.each([
  '',
  'a + b',
  'v = 1/0',
  'x = sqrt(-1)',
  'x=2x',
  'log = 3',
  '4 + 3)',
  'window.open(1)',
  'Math.sin(0)',
  'constructor(1)',
  '__proto__',
  '1+'.repeat(61) + '1',
])('rejects unsupported calculations: %s', (source) => {
  expect(() => calculate(source)).toThrow()
})
it('traces a variable and breaks the curve at asymptotes', () => {
  const curve = plotCurve(plot)
  expect(curve.sample(0.5)).toMatchObject({ x: 0, y: 0 })
  expect(curve.sample(0.75).y).toBeCloseTo(2 * Math.sin(2))
  const inverse = plotCurve({ ...plot, formula: '1/x' })
  const svg = decodeURIComponent(inverse.url.split(',')[1])
  const line = new DOMParser()
    .parseFromString(svg, 'image/svg+xml')
    .querySelector('path:last-child')
  expect(line?.getAttribute('d')?.match(/M/g)).toHaveLength(2)
  expect(svg).not.toMatch(/NaN|Infinity/)
  expect(() => plotCurve({ ...plot, xmin: 5 })).toThrow('maximum')
})
it('exports an offline graph with editable metadata and a calculation with its results', () => {
  const figure = exportNote(document, plot)
  expect(figure.querySelector('img')?.src).toMatch(/^data:image\/svg\+xml/)
  expect(readNoteElement(figure)).toEqual(plot)
  const calculation = exportNote(document, {
    kind: 'calculation',
    lines: 'n = 5\nn^2',
  })
  expect(calculation.querySelector('div:last-child dd')?.textContent).toBe('25')
})
