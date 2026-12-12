import { AudioLinesIcon, SquareIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '#/components/ui/button'
import { waveform, sampleRate, repeats } from './waveform'
import type { Curve } from './waveform'

export function Listen({ curve }: { curve: Curve }) {
  const [playing, setPlaying] = useState(false)
  const current = useRef<AudioContext | null>(null)

  useEffect(
    () => () => {
      const context = current.current
      current.current = null
      void context?.close()
    },
    [],
  )

  function stop() {
    if (!current.current) return
    void current.current.close()
    current.current = null
    setPlaying(false)
  }

  async function play() {
    if (current.current) return stop()
    let samples
    try {
      samples = waveform(curve)
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Could not play this curve.',
      )
      return
    }
    let context: AudioContext | undefined
    try {
      context = new AudioContext()
      current.current = context
      setPlaying(true)
      const buffer = context.createBuffer(1, samples.length, sampleRate)
      buffer.copyToChannel(samples, 0)
      const source = context.createBufferSource()
      source.buffer = buffer
      source.loop = true
      const gain = context.createGain()
      source.connect(gain).connect(context.destination)
      await context.resume()
      if (current.current !== context) return
      const start = context.currentTime
      gain.gain.setValueAtTime(0, start)
      gain.gain.linearRampToValueAtTime(0.07, start + 0.04)
      gain.gain.setValueAtTime(0.07, start + 1.92)
      gain.gain.linearRampToValueAtTime(0, start + 2)
      source.onended = () => {
        if (current.current === context) stop()
      }
      source.start(start)
      source.stop(start + 2)
    } catch {
      if (context && context !== current.current) return
      stop()
      toast.error('Could not play audio in this browser.')
    }
  }

  return (
    <Button
      type="button"
      size="xs"
      variant="secondary"
      className="font-sans print:hidden"
      onClick={() => void play()}
      title={
        'Loop the x range ' + repeats + ' times per second for two seconds'
      }
    >
      {playing ? (
        <>
          <SquareIcon />
          Stop
        </>
      ) : (
        <>
          <AudioLinesIcon />
          Listen
        </>
      )}
    </Button>
  )
}
