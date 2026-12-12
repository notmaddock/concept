import type { NumberNote } from '../note'
import { calculate } from './expression'
import { plotCurve } from './plot'

export function numberText(note: NumberNote) {
  if (note.kind === 'plot')
    return `y = ${note.formula} (x: ${note.xmin} to ${note.xmax}, y: ${note.ymin} to ${note.ymax}${/\ba\b/.test(note.formula) ? ', a = ' + note.parameter : ''})`
  try {
    return calculate(note.lines)
      .map(({ line, value }) => line + '  →  ' + value)
      .join('\n')
  } catch {
    return note.lines
  }
}

export function exportNumbers(element: HTMLElement, note: NumberNote) {
  const document = element.ownerDocument
  try {
    if (note.kind === 'plot') {
      const legend = document.createElement('figcaption')
      legend.dataset.plotLegend = ''
      legend.textContent = numberText(note)
      const image = document.createElement('img')
      image.alt = numberText(note)
      image.dataset.plot = ''
      image.src = plotCurve(note).url
      element.append(legend, image)
    } else {
      const list = document.createElement('dl')
      list.dataset.calculations = ''
      for (const { line, value } of calculate(note.lines)) {
        const row = document.createElement('div')
        const term = document.createElement('dt')
        term.textContent = line
        const result = document.createElement('dd')
        result.textContent = value
        row.append(term, result)
        list.append(row)
      }
      element.append(list)
    }
  } catch {
    element.textContent = numberText(note)
  }
}
