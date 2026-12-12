import katex from 'katex'
import 'katex/dist/katex.min.css'

export function equationMarkup(
  source: string,
  display: boolean,
  portable = false,
) {
  return katex.renderToString(source, {
    displayMode: display,
    output: portable ? 'mathml' : 'htmlAndMathml',
    trust: false,
    strict: 'error',
    throwOnError: true,
    maxSize: 25,
    maxExpand: 500,
  })
}
