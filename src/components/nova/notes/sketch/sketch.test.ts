import { expect, it } from 'vitest'
import { exportNote, readNoteElement } from '../note-html'
import { parseNote } from '../note'
import { move } from './gesture'
import { board, sketchImage, strokePath } from './sketch'
import type { Sketch, Stroke } from './sketch'

const line: Stroke = {
  kind: 'line',
  ink: 'Teal',
  width: 8,
  points: [
    [25, 25],
    [325, 300],
  ],
}
const sample: Sketch = {
  kind: 'sketch',
  strokes: [line],
  grid: true,
  description: 'A <script> & "label"',
}

it('keeps paths inside the board and retains geometry at the boundary', () => {
  const gesture = { first: line.points[0], pointer: 1, path: line, index: 0 }
  const result = move(gesture, [750, 390], 20)
  expect(result.points).toEqual([
    [500, 125],
    [800, 400],
  ])
  expect(move(gesture, [0, 0], 20).points).toEqual([
    [0, 0],
    [300, 275],
  ])
  expect(line.points[0]).toEqual([25, 25])
  expect(
    move(
      { first: line.points[0], pointer: 2, path: { ...line, kind: 'pen' } },
      [330, 310],
      2,
    ).points,
  ).toHaveLength(2)
})
it('renders editable shapes without putting author text in the SVG', () => {
  const paths = [
    line,
    { ...line, kind: 'ellipse' },
    { ...line, kind: 'rectangle' },
    { ...line, kind: 'arrow' },
    { ...line, kind: 'pen' },
  ] satisfies Stroke[]
  expect(paths.map(strokePath)).toEqual([
    'M25 25L325 300',
    expect.stringMatching(/A150 137.5/),
    'M25 25H325V300H25Z',
    expect.stringMatching(/M25 25L325 300M/),
    'M25 25L325,300',
  ])
  const note = { ...sample, strokes: paths }
  const data = decodeURIComponent(sketchImage(note).split(',')[1])
  expect(data).not.toContain('script')
  expect(
    new DOMParser()
      .parseFromString(data, 'image/svg+xml')
      .querySelectorAll('path'),
  ).toHaveLength(5)
  const html = exportNote(document, note)
  expect(html.querySelector('img')?.alt).toBe(sample.description)
  expect(readNoteElement(html)).toEqual(note)
})

it('rejects arbitrary colors, excessive strokes, invalid coordinates and oversized drawings', () => {
  for (const strokes of [
    [],
    [{ ...line, ink: 'url(https://example.com)' }],
    [{ ...line, width: 50 }],
    [
      {
        ...line,
        points: [
          [0, 0],
          [801, 4],
        ],
      },
    ],
    Array(board.strokes + 1).fill(line),
    [
      { ...line, kind: 'pen', points: Array(board.points).fill([100, 100]) },
      line,
    ],
  ])
    expect(parseNote({ ...sample, strokes })).toBeNull()
})
