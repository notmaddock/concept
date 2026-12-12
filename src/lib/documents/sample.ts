import { $createParagraphNode, $createTextNode, $getRoot } from 'lexical'
import type { LexicalNode } from 'lexical'
import { $createHeadingNode, $createQuoteNode } from '@lexical/rich-text'
import { $createCodeNode } from '@lexical/code'
import { $createListItemNode, $createListNode } from '@lexical/list'
import { $createHorizontalRuleNode } from '@lexical/extension'
import {
  $createTableCellNode,
  $createTableNode,
  $createTableRowNode,
  TableCellHeaderStates,
} from '@lexical/table'
import {
  $createColumnLayoutNode,
  $createColumnNode,
} from '#/components/nova/columns/ColumnLayoutNode'
import { $createTableOfContentsNode } from '#/components/nova/outline/TableOfContentsNode'
import {
  $persistHeadingIds,
  $readOutline,
} from '#/components/nova/outline/outline'
import { $createNoteNode } from '#/components/nova/notes/NoteNode'
import { $createCalloutNode } from '#/components/nova/callouts/CalloutNode'
import type { CalloutType } from '#/components/nova/callouts/CalloutNode'
import { $setDocumentTheme } from './document-theme'
import { buildSnapshot } from './import'
import { equipmentSketch } from './sample-sketch'
import { importConcept } from './concept-file'

export const sampleName = 'Signal Station 07'

function $paragraph(...parts: (string | LexicalNode)[]) {
  return $createParagraphNode().append(
    ...parts.map((part) =>
      typeof part === 'string' ? $createTextNode(part) : part,
    ),
  )
}

function $section(title: string) {
  return $createHeadingNode('h2').append($createTextNode(title))
}

function $callout(kind: CalloutType, text: string) {
  return $createCalloutNode(kind).append($createTextNode(text))
}

function $observations() {
  const table = $createTableNode()
  const readings = [
    ['Start', 'Fan', 'Cycles in 12 s', 'Peak voltage'],
    ['02:10', 'On', '3', '2.0 V'],
    ['02:14', 'Off', '0', '0.1 V'],
    ['02:18', 'On', '3', '2.0 V'],
    ['02:22', 'Off', '0', '0.1 V'],
  ]
  for (const [index, values] of readings.entries()) {
    const row = $createTableRowNode()
    for (const value of values)
      row.append(
        $createTableCellNode(
          index ? TableCellHeaderStates.NO_STATUS : TableCellHeaderStates.ROW,
        ).append($paragraph(value)),
      )
    table.append(row)
  }
  return table
}

function $populateSample() {
  $setDocumentTheme('space')
  $getRoot().append(
    $createHeadingNode('h1').append($createTextNode('The four-second signal')),
    $paragraph(
      $createNoteNode({
        kind: 'status',
        label: 'Night shift',
        color: 'Violet',
      }),
      '   ',
      $createNoteNode({ kind: 'date', date: '2026-12-12', format: 'Short' }),
      '   ',
      $createNoteNode({
        kind: 'progress',
        value: 0,
        checklist: true,
        color: 'Green',
      }),
    ),
    $paragraph(
      'At 02:10, the receiver picked up a pulse every four seconds. We pointed the antenna at the floor. The pulse stayed.',
    ),
    $paragraph(
      $createTextNode('Try it. ').toggleFormat('bold'),
      'Trace the wave with x. Press Listen, then move a to zero and listen again. What’s left?',
    ),
    $createNoteNode({
      kind: 'plot',
      formula: 'a * sin(pi * x / 2) + 0.35 * sin(3 * pi * x / 2)',
      xmin: 0,
      xmax: 12,
      ymin: -3,
      ymax: 3,
      parameter: 2,
    }),
    $createNoteNode({
      kind: 'details',
      title: 'Reveal the second signal',
      body: 'Nine small cycles in twelve seconds. Listen loops the entire graph 100 times per second, so you hear a 900 Hz tone. Slide a back to 2 to bring back the lower 300 Hz tone.',
    }),
    $createHorizontalRuleNode(),
    $createTableOfContentsNode(),
    $section('01   Measure the pulse'),
    $paragraph(
      'We counted three full cycles in twelve seconds. The period is ',
      $createNoteNode({
        kind: 'inline-equation',
        source: 'T = 4\\,\\mathrm{s}',
      }),
      '. Frequency tells us how many cycles fit into one second.',
    ),
    $createNoteNode({
      kind: 'equation',
      source:
        'f = \\frac{1}{T} = \\frac{3}{12}\\,\\mathrm{Hz} = 0.25\\,\\mathrm{Hz}',
    }),
    $createNoteNode({
      kind: 'calculation',
      lines:
        'cycles = 3\nseconds = 12\nfrequency = cycles / seconds\nperiod = 1 / frequency',
    }),
    $callout(
      'Tip',
      'Edit the calculation and change cycles to 9. The last two lines will update together. Use the expand icon on any graph to zoom or save a PNG.',
    ),
    $section('02   Find the source'),
    $paragraph(
      'The antenna test gave us a new suspect. A desk fan was plugged into the same power strip as the receiver.',
    ),
    $createNoteNode(equipmentSketch()),
    $paragraph(
      $createTextNode('Field sketch. ').toggleFormat('italic'),
      'Use the pencil to move a stroke, erase an arrow or draw a second power supply.',
    ),
    $createNoteNode({
      kind: 'diagram',
      source:
        'flowchart LR\n  A[Pulse detected] --> B{Fan running?}\n  B -->|Yes| C[Switch it off]\n  B -->|No| D[Check cables]\n  C --> E[Record again]',
    }),
    $observations(),
    $createNoteNode({
      kind: 'diagram',
      source:
        'xychart-beta\n  title "Peak voltage by trial"\n  x-axis [A, B, C, D]\n  y-axis "Volts" 0 --> 2.5\n  bar [2, 0.1, 2, 0.1]',
    }),
    $createColumnLayoutNode().append(
      $createColumnNode()
        .clear()
        .append(
          $callout(
            'Note',
            'These are simulated readings. Each trial lasts twelve seconds.',
          ),
        ),
      $createColumnNode()
        .clear()
        .append(
          $callout(
            'Warning',
            'The chart has its own data. Edit the Mermaid source to change the bars.',
          ),
        ),
    ),
    $createNoteNode({
      kind: 'details',
      title: 'Open the shift log',
      body: '02:25   The pulse disappeared twice when we switched off the fan.\n02:31   We left the receiver running and moved the fan across the room.\n02:36   Next test: power the receiver from a battery.',
    }),
    $section('03   Hand off the experiment'),
    $createQuoteNode().append(
      $createTextNode('We found a pattern. We still need to explain it.'),
    ),
    $callout(
      'Important',
      'Keep the antenna position, recording length and receiver settings fixed across trials.',
    ),
    $paragraph(
      'Check the last task to bring the progress bar at the top to 100%.',
    ),
    $createListNode('check').append(
      ...[
        'Record a baseline',
        'Repeat with the fan off',
        'Repeat with the fan on',
        'Test a separate power supply',
      ].map((task, index) =>
        $createListItemNode(index < 3).append($createTextNode(task)),
      ),
    ),
    $callout(
      'Caution',
      'A quieter trace alone cannot distinguish electrical interference from vibration.',
    ),
    $paragraph(
      'Use this function to compare recordings with different durations.',
    ),
    $createCodeNode('javascript').append(
      $createTextNode(
        'const frequency = (cycles, seconds) => cycles / seconds',
      ),
    ),
    $section('04   Test your memory'),
    $paragraph(
      'Reveal one answer here or choose ',
      $createTextNode('Tools → Study cards').toggleFormat('bold'),
      ' to shuffle the deck and retry missed questions.',
    ),
    ...[
      [
        'What is the period of the main signal?',
        'Four seconds. Three cycles fit into twelve seconds.',
      ],
      [
        'What happens when a reaches zero?',
        'Only the faster wave remains. It completes nine cycles in twelve seconds, or 0.75 Hz.',
      ],
      [
        'Why repeat the fan test?',
        'Repetition helps rule out a one-off change. A separate power supply would help isolate the cause.',
      ],
    ].map(([title, body]) =>
      $createNoteNode({ kind: 'flashcard', title, body }),
    ),
    $createHorizontalRuleNode(),
    $paragraph(
      $createTextNode('Your turn. ').toggleFormat('bold'),
      'Type / on the next line to add a block. Click a label to edit it or use the pencil on a figure. Help → Create sample document makes a fresh local copy.',
    ),
    $createParagraphNode(),
  )
  $persistHeadingIds()
}

export async function createSample() {
  let heading: string | undefined
  const sample = await buildSnapshot(sampleName, () => {
    $populateSample()
    heading = $readOutline()[0]?.id
  })
  return { document: await importConcept(sample), heading }
}
