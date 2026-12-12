import { inputLimit } from './limits'
import { sketchSchema } from './sketch/sketch'
import { numberText } from './numbers/number-export'
import { z } from 'zod'

export const colors = [
  'Slate',
  'Blue',
  'Violet',
  'Rose',
  'Amber',
  'Green',
] as const
export const dateFormats = ['Short', 'Long', 'ISO'] as const
const fold = {
  title: z.string().trim().min(1).max(240),
  body: z.string().trim().min(1).max(inputLimit.details),
}

const limit = z.number().min(-1e6).max(1e6)
const equationSource = z.string().trim().min(1).max(inputLimit.equation)
export const noteSchema = z.discriminatedUnion('kind', [
  sketchSchema,
  z.object({
    kind: z.literal('status'),
    label: z.string().trim().min(1).max(inputLimit.status),
    color: z.enum(colors),
  }),
  z.object({
    kind: z.literal('date'),
    date: z.iso.date(),
    format: z.enum(dateFormats),
  }),
  z.object({
    kind: z.literal('progress'),
    checklist: z.boolean().optional(),
    value: z.number().int().min(0).max(100),
    color: z.enum(colors),
  }),
  z.object({ kind: z.literal('flashcard'), ...fold }),
  z.object({ kind: z.literal('details'), ...fold }),
  z.object({
    kind: z.literal('plot'),
    formula: z.string().trim().min(1).max(inputLimit.plot),
    xmin: limit,
    xmax: limit,
    ymin: limit,
    ymax: limit,
    parameter: z.number().min(-5).max(5),
  }),
  z.object({
    kind: z.literal('calculation'),
    lines: z.string().trim().min(1).max(inputLimit.calculation),
  }),
  z.object({ kind: z.literal('equation'), source: equationSource }),
  z.object({
    kind: z.literal('inline-equation'),
    source: equationSource.regex(/^[^\r\n]+$/),
  }),
  z.object({
    kind: z.literal('diagram'),
    source: z.string().trim().min(1).max(inputLimit.diagram),
  }),
])
export type Note = z.infer<typeof noteSchema>
export type NoteKind = Note['kind']
export type Plot = Extract<Note, { kind: 'plot' }>
export type NumberNote = Extract<Note, { kind: 'plot' | 'calculation' }>
export type TechnicalNote = Extract<Note, { source: string }>
export type Flashcard = Extract<Note, { kind: 'flashcard' }>

export function inlineNote(note: Note) {
  return (
    note.kind === 'inline-equation' ||
    note.kind === 'status' ||
    note.kind === 'date' ||
    note.kind === 'progress'
  )
}

export function noteText(note: Note): string {
  switch (note.kind) {
    case 'sketch':
      return note.description
        ? '[Sketch: ' + note.description + ']'
        : '[Sketch]'
    case 'plot':
    case 'calculation':
      return numberText(note)
    case 'equation':
    case 'inline-equation':
    case 'diagram':
      return note.source
    case 'date':
      return note.format === 'ISO'
        ? note.date
        : new Intl.DateTimeFormat('en', {
            dateStyle: note.format === 'Long' ? 'full' : 'medium',
            timeZone: 'UTC',
          }).format(new Date(note.date + 'T00:00:00Z'))
    case 'status':
      return note.label
    case 'progress':
      return note.value + '%'
    case 'flashcard':
    case 'details':
      return note.title + '\n' + note.body
  }
}

export function parseNote(input: unknown): Note | null {
  const parsed = noteSchema.safeParse(input)
  return parsed.success ? parsed.data : null
}

export function initialNote(kind: NoteKind, selection: string): Note {
  switch (kind) {
    case 'sketch':
      return { kind, strokes: [], description: selection, grid: true }
    case 'plot':
      return {
        kind,
        formula: selection || 'a * sin(x)',
        xmin: -8,
        xmax: 8,
        ymin: -4,
        ymax: 4,
        parameter: 2,
      }
    case 'calculation':
      return { kind, lines: selection }
    case 'equation':
    case 'inline-equation':
    case 'diagram':
      return { kind, source: selection }
    case 'status':
      return {
        kind,
        label: selection || 'In progress',
        color: 'Blue',
      }
    case 'date': {
      const today = new Date()
      today.setMinutes(today.getMinutes() - today.getTimezoneOffset())
      return { kind, date: today.toISOString().slice(0, 10), format: 'Short' }
    }
    case 'progress':
      return { kind, value: 50, color: 'Green' }
    case 'flashcard':
    case 'details':
      return { kind, title: '', body: selection }
  }
}
