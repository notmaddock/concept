import type { plotCurve } from './plot'

export type Curve = ReturnType<typeof plotCurve>
export const sampleRate = 48000
export const repeats = 100

// One loop spans the x window. Remove the DC offset before normalizing so
// a large constant term cannot drown out a small oscillation.
export function waveform(curve: Curve) {
  const size = sampleRate / repeats
  const samples = Array.from(
    { length: size },
    (_, i) => curve.sample(i / size).y,
  )
  if (!samples.every(Number.isFinite))
    throw new Error('Choose a range where the curve is defined.')
  const peak = Math.max(...samples.map(Math.abs))
  if (!peak) throw new Error('A flat line has no sound.')
  const scaled = samples.map((value) => value / peak)
  const average = scaled.reduce((sum, value) => sum + value, 0) / size
  const amplitude = Math.max(
    ...scaled.map((value) => Math.abs(value - average)),
  )
  if (amplitude < 1e-12) throw new Error('A flat line has no sound.')
  return Float32Array.from(scaled, (value) => (value - average) / amplitude)
}
