import type { Plot } from '../note'
import { expression, formatNumber } from './expression'

export const frame = {
  width: 640,
  height: 260,
  left: 60,
  right: 612,
  top: 20,
  bottom: 226,
}

function point(min: number, max: number, t: number) {
  return min + (max - min) * t
}

export function plotCurve(plot: Plot) {
  const { xmin, xmax, ymin, ymax, parameter } = plot
  if (!(xmax > xmin && ymax > ymin))
    throw new Error('Each maximum must be greater than its minimum.')
  const evaluate = expression(plot.formula)
  const { left, right, top, bottom, width, height } = frame
  const sample = (t: number) => {
    const x = point(xmin, xmax, t)
    const y = evaluate(x, parameter)
    return {
      x,
      y,
      cx: point(left, right, t),
      cy: point(bottom, top, (y - ymin) / (ymax - ymin)),
    }
  }
  const grid: string[] = []
  for (let i = 0; i <= 4; i++) {
    const t = i / 4
    const x = point(left, right, t)
    const y = point(bottom, top, t)
    grid.push(
      `<path d="M${x} ${top}V${bottom}M${left} ${y}H${right}" stroke="#d9e5e5"/>`,
      `<text x="${x}" y="${bottom + 22}" text-anchor="middle">${formatNumber(point(xmin, xmax, t), 4)}</text>`,
      `<text x="${left - 10}" y="${y + 5}" text-anchor="end">${formatNumber(point(ymin, ymax, t), 4)}</text>`,
    )
  }
  const axes = []
  if (xmin <= 0 && xmax >= 0)
    axes.push(`M${point(left, right, -xmin / (xmax - xmin))} ${top}V${bottom}`)
  if (ymin <= 0 && ymax >= 0)
    axes.push(`M${left} ${point(bottom, top, -ymin / (ymax - ymin))}H${right}`)
  const paths: string[] = []
  let drawing = false
  for (let i = 0; i <= 600; i++) {
    const { cx, cy } = sample(i / 600)
    // Break the path at gaps instead of joining opposite sides of an asymptote.
    if (!Number.isFinite(cy) || cy < top - 1 || cy > bottom + 1) {
      drawing = false
      continue
    }
    paths.push((drawing ? 'L' : 'M') + cx.toFixed(2) + ' ' + cy.toFixed(2))
    drawing = true
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="system-ui,sans-serif" font-size="13" fill="#485f66">
    <rect width="100%" height="100%" rx="12" fill="#f4f9f9"/>
    ${grid.join('')}
    <path d="${axes.join('')}" stroke="#849ea2" stroke-width="1.5"/>
    <path d="${paths.join('')}" fill="none" stroke="#007e73" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>`
  return {
    sample,
    visible: paths.length > 1,
    url: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg),
  }
}
