import { inputLimit } from '../limits'
import DOMPurify from 'dompurify'

let worker: Worker | undefined
let idle: ReturnType<typeof setTimeout> | undefined
let queue = Promise.resolve()
const recent = new Map<string, Promise<string>>()

function stopWorker() {
  worker?.terminate()
  worker = undefined
}

// Imported diagrams are untrusted. Bound layout time off the main thread and
// only display the result in an image, never as part of the editor DOM.
function render(source: string) {
  return new Promise<string>((resolve, reject) => {
    clearTimeout(idle)
    worker ??= new Worker(new URL('./diagram-worker.ts', import.meta.url), {
      type: 'module',
    })
    const fail = () => {
      clearTimeout(timeout)
      stopWorker()
      reject(
        new Error(
          'Could not lay out this diagram. Check the syntax or simplify it.',
        ),
      )
    }
    const timeout = setTimeout(fail, 8000)
    worker.onerror = fail
    worker.onmessage = ({ data }: MessageEvent<{ svg: string | null }>) => {
      if (!data.svg || data.svg.length > 1_000_000) return fail()
      try {
        const safe = DOMPurify.sanitize(data.svg, {
          USE_PROFILES: { svg: true },
          FORBID_TAGS: ['foreignObject', 'image', 'a', 'animate', 'set', 'use'],
          FORBID_ATTR: ['href', 'xlink:href'],
        })
        if (!safe.startsWith('<svg')) return fail()
        resolve('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(safe))
        clearTimeout(timeout)
        idle = setTimeout(stopWorker, 30000)
      } catch {
        fail()
      }
    }
    worker.postMessage(source)
  })
}

export function diagramImage(source: string): Promise<string> {
  const cached = recent.get(source)
  if (cached) return cached
  const header =
    source
      .split(/\r?\n/)
      .find((line) => line.trim() && !line.trim().startsWith('%%'))
      ?.trim() ?? ''
  if (
    !/^(?:graph|flowchart|sequenceDiagram|classDiagram|erDiagram|stateDiagram(?:-v2)?|xychart(?:-beta)?)\b/i.test(
      header,
    )
  ) {
    return Promise.reject(
      new Error(
        'Use a Mermaid flowchart, sequence, class, ER, state or XY diagram.',
      ),
    )
  }
  if (
    source.length > inputLimit.diagram ||
    source.split(/[;\n]/).length > 120
  ) {
    return Promise.reject(
      new Error('Use up to 120 statements and 8,000 characters.'),
    )
  }
  if (recent.size >= 16) recent.delete(recent.keys().next().value!)
  const result = queue.then(() => render(source))
  recent.set(source, result)
  queue = result.then(
    () => {},
    () => {
      recent.delete(source)
    },
  )
  return result
}
