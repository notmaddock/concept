import { expect, it } from 'vitest'
import { plotCurve } from './plot'
import { repeats, sampleRate, waveform } from './waveform'
import type { Plot } from '../note'

const signal: Plot = {
  kind: 'plot',
  formula: 'a * sin(pi * x / 2) + 0.35 * sin(3 * pi * x / 2)',
  xmin: 0,
  xmax: 12,
  ymin: -3,
  ymax: 3,
  parameter: 2,
}

function strength(samples: Float32Array, frequency: number) {
  const sum = samples.reduce(
    (value, sample, i) =>
      value + sample * Math.sin((2 * Math.PI * frequency * i) / sampleRate),
    0,
  )
  return Math.abs((sum * 2) / samples.length)
}

it('turns three cycles into a 300 Hz tone and isolates the 900 Hz harmonic at zero', () => {
  const both = waveform(plotCurve(signal))
  const harmonic = waveform(plotCurve({ ...signal, parameter: 0 }))
  expect(both.length * repeats).toBe(sampleRate)
  expect(Math.max(...both.map(Math.abs))).toBeCloseTo(1)
  expect(strength(both, 300) / strength(both, 900)).toBeCloseTo(2 / 0.35)
  expect(strength(harmonic, 300)).toBeLessThan(1e-6)
  expect(strength(harmonic, 900)).toBeCloseTo(1)
})

it('rejects silent or undefined samples and removes offsets', () => {
  expect(() => waveform(plotCurve({ ...signal, formula: 'x / 0' }))).toThrow(
    'defined',
  )
  expect(() => waveform(plotCurve({ ...signal, formula: 'pi' }))).toThrow(
    'flat',
  )
  const normalized = waveform(plotCurve({ ...signal, formula: '1e6 + x' }))
  expect(Math.min(...normalized)).toBeCloseTo(-1)
  expect(Math.max(...normalized)).toBeCloseTo(1)
})
