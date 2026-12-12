import { createCommand } from 'lexical'
import type { NodeKey } from 'lexical'
import {
  ChartSplineIcon,
  CalculatorIcon,
  SigmaIcon,
  NetworkIcon,
  RadicalIcon,
  CalendarDaysIcon,
  CircleGaugeIcon,
  ListCollapseIcon,
  LayersIcon,
  TagIcon,
  PenToolIcon,
} from 'lucide-react'
import type { NoteKind } from './note'

export const OPEN_NOTE_COMMAND = createCommand<{
  kind: NoteKind
  key?: NodeKey
}>('OPEN_NOTE')
export const STUDY_CARDS_COMMAND = createCommand<void>('STUDY_CARDS')

export const noteOptions = {
  status: {
    label: 'Status',
    icon: TagIcon,
    keywords: ['tag', 'badge', 'label', 'chip'],
  },
  date: {
    label: 'Date',
    icon: CalendarDaysIcon,
    keywords: ['today', 'calendar', 'deadline'],
  },
  progress: {
    label: 'Progress',
    icon: CircleGaugeIcon,
    keywords: ['percentage', 'meter', 'bar', 'tasks', 'checklist'],
  },
  equation: {
    label: 'Equation',
    icon: SigmaIcon,
    keywords: ['math', 'latex', 'formula', 'display', 'block'],
  },
  'inline-equation': {
    label: 'Inline equation',
    icon: RadicalIcon,
    keywords: ['math', 'latex', 'formula'],
  },
  plot: {
    label: 'Function plot',
    icon: ChartSplineIcon,
    keywords: ['graph', 'curve', 'math', 'function', 'slider'],
  },
  calculation: {
    label: 'Calculation',
    icon: CalculatorIcon,
    keywords: ['calculator', 'math', 'variables', 'scratchpad'],
  },
  diagram: {
    label: 'Mermaid diagram',
    icon: NetworkIcon,
    keywords: ['flowchart', 'graph', 'sequence', 'uml', 'xy chart'],
  },
  sketch: {
    label: 'Sketch',
    icon: PenToolIcon,
    keywords: ['drawing', 'pen', 'whiteboard', 'doodle', 'draw', 'canvas'],
  },
  details: {
    label: 'Collapsible section',
    icon: ListCollapseIcon,
    keywords: ['fold', 'toggle', 'details', 'summary'],
  },
  flashcard: {
    label: 'Flashcard',
    icon: LayersIcon,
    keywords: ['study', 'quiz', 'answer', 'question'],
  },
} satisfies Record<
  NoteKind,
  { label: string; icon: typeof TagIcon; keywords: string[] }
>

export const noteKinds = Object.keys(noteOptions) as NoteKind[]
