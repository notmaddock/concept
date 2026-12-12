import { useEffect, useState } from 'react'
import type { TechnicalNote } from '../note'
import { diagramImage } from './diagram'

function Diagram({ source }: { source: string }) {
  const [image, setImage] = useState<string>()
  useEffect(() => {
    let current = true
    void diagramImage(source).then(
      (url) => {
        if (current) setImage(url)
      },
      () => {
        if (current) setImage('')
      },
    )
    return () => {
      current = false
    }
  }, [source])
  return image ? (
    <img data-diagram="" alt={'Mermaid diagram: ' + source} src={image} />
  ) : (
    <pre
      className="font-mono text-xs whitespace-pre-wrap"
      aria-busy={image === undefined}
    >
      {source}
    </pre>
  )
}

function Equation({ source, display }: { source: string; display: boolean }) {
  const [markup, setMarkup] = useState('')
  useEffect(() => {
    let current = true
    void import('./equation')
      .then(({ equationMarkup }) => {
        if (current) setMarkup(equationMarkup(source, display))
      })
      .catch(() => {
        if (current) setMarkup('')
      })
    return () => {
      current = false
    }
  }, [source, display])
  if (!markup) return <code>{source}</code>
  return (
    <span
      role="math"
      aria-label={source}
      dangerouslySetInnerHTML={{ __html: markup }}
    />
  )
}

export default function TechnicalView({ note }: { note: TechnicalNote }) {
  if (note.kind === 'diagram')
    return <Diagram key={note.source} source={note.source} />
  return (
    <Equation
      key={note.kind + note.source}
      display={note.kind === 'equation'}
      source={note.source}
    />
  )
}
