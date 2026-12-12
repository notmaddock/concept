import { inputLimit } from '../limits'
import { useEffect, useState } from 'react'
import { Button } from '#/components/ui/button'
import { Label } from '#/components/ui/label'
import { Textarea } from '#/components/ui/textarea'
import type { TechnicalNote } from '../note'
import TechnicalView from './TechnicalView'

const diagrams = [
  [
    'Flowchart',
    'flowchart LR\n  A[Draft] --> B{Review}\n  B -->|Ready| C[Publish]\n  B -->|Revise| A',
  ],
  [
    'Sequence',
    'sequenceDiagram\n  Alice->>Bob: Send draft\n  Bob-->>Alice: Send feedback',
  ],
  [
    'XY chart',
    'xychart-beta\n  x-axis [Mon, Tue, Wed, Thu, Fri]\n  y-axis "Pages" 0 --> 10\n  bar [2, 6, 4, 8, 7]',
  ],
]
const equations = [
  ['Fraction', '\\frac{a}{b}'],
  ['Integral', '\\int_0^1 x^2\\,dx = \\frac{1}{3}'],
  ['Series', '\\sum_{n=1}^{\\infty} \\frac{1}{n^2} = \\frac{\\pi^2}{6}'],
]

export function TechnicalFields({
  note,
  change,
}: {
  note: TechnicalNote
  change: (next: TechnicalNote) => void
}) {
  const [preview, setPreview] = useState(note)
  useEffect(() => {
    const timer = setTimeout(() => setPreview(note), 300)
    return () => clearTimeout(timer)
  }, [note])
  const diagram = note.kind === 'diagram'
  return (
    <>
      <div
        className="grid max-h-[35dvh] min-h-24 min-w-0 place-items-center overflow-auto rounded-xl bg-muted/50 p-4"
        data-technical-preview=""
      >
        {preview.source.trim() && <TechnicalView note={preview} />}
      </div>
      <div className="flex flex-wrap items-center gap-1">
        <Label htmlFor="note-source" className="mr-auto">
          {diagram ? 'Mermaid' : 'LaTeX'}
        </Label>
        {(diagram ? diagrams : equations).map(([title, source]) => (
          <Button
            key={title}
            type="button"
            variant="secondary"
            size="xs"
            onClick={() => change({ ...note, source })}
          >
            {title}
          </Button>
        ))}
      </div>
      <Textarea
        autoFocus
        id="note-source"
        spellCheck={false}
        maxLength={inputLimit[note.kind]}
        className="max-h-[30dvh] min-h-24 font-mono text-sm"
        placeholder={diagram ? 'flowchart LR\n  A --> B' : 'E = mc^2'}
        value={note.source}
        onChange={(event) => change({ ...note, source: event.target.value })}
      />
    </>
  )
}
