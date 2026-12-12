import { renderMermaidSVG } from 'beautiful-mermaid'

// The bundled ELK checks for a document to choose its synchronous layout
// adapter. In a worker it would instead replace our message handler.
// beautiful-mermaid also writes self back after initializing that adapter.
Object.defineProperties(globalThis, {
  document: { value: null },
  self: { value: globalThis, writable: true },
})

self.onmessage = ({ data }: MessageEvent<string>) => {
  try {
    const svg = renderMermaidSVG(data, {
      bg: '#ffffff',
      fg: '#293744',
      muted: '#394c58',
      accent: '#127f75',
      surface: '#eff7f5',
      border: '#75a39e',
      line: '#668480',
      transparent: true,
      font: 'Arial',
      padding: 16,
    })
    self.postMessage({ svg: svg.replace(/@import url\('[^']*'\);/g, '') })
  } catch {
    self.postMessage({ svg: null })
  }
}
