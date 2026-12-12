import { CheckIcon, RotateCcwIcon, ShuffleIcon } from 'lucide-react'
import { useState } from 'react'
import { Button } from '#/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '#/components/ui/dialog'
import type { Flashcard } from './note'

function shuffle(cards: Flashcard[]) {
  const next = [...cards]
  for (let index = next.length - 1; index > 0; index--) {
    const other = Math.floor(Math.random() * (index + 1))
    ;[next[index], next[other]] = [next[other], next[index]]
  }
  return next
}

export default function StudyDialog({
  cards,
  close,
}: {
  cards: Flashcard[]
  close: () => void
}) {
  const [deck, setDeck] = useState(cards)
  const [index, setIndex] = useState(0)
  const [revealed, setRevealed] = useState(false)
  const [retry, setRetry] = useState<Flashcard[]>([])
  const current = deck.at(index)
  function advance(again: boolean) {
    if (!current) return
    if (again) setRetry([...retry, current])
    setIndex(index + 1)
    setRevealed(false)
  }
  function restart(next: Flashcard[]) {
    setIndex(0)
    setDeck(next)
    setRetry([])
    setRevealed(false)
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <DialogContent
        finalFocus={false}
        className="max-h-[90dvh] gap-4 overflow-auto sm:max-w-lg"
      >
        <DialogHeader>
          <DialogTitle>Study cards</DialogTitle>
        </DialogHeader>
        <div className="flex items-center gap-3 text-xs text-muted-foreground tabular-nums">
          <progress
            className="h-1.5 grow accent-primary"
            value={index}
            max={deck.length}
            aria-label="Cards reviewed"
          />
          {index} / {deck.length}
        </div>
        <div
          aria-live="polite"
          aria-atomic
          className="flex min-h-48 min-w-0 flex-col justify-center gap-4 rounded-2xl bg-muted/50 p-6 text-center wrap-anywhere"
        >
          {current ? (
            <>
              <p className="text-xl font-semibold">{current.title}</p>
              {revealed && (
                <p className="border-t pt-4 text-base whitespace-pre-wrap">
                  {current.body}
                </p>
              )}
            </>
          ) : (
            <>
              <p className="text-xl font-semibold">
                {retry.length ? 'Round complete' : 'All cards mastered'}
              </p>
              <p>
                {deck.length - retry.length} of {deck.length} correct this round
              </p>
            </>
          )}
        </div>
        <DialogFooter>
          {current ? (
            revealed ? (
              <>
                <Button variant="outline" onClick={() => advance(true)}>
                  <RotateCcwIcon />
                  Review again
                </Button>
                <Button onClick={() => advance(false)}>
                  <CheckIcon />
                  Got it
                </Button>
              </>
            ) : (
              <>
                {index === 0 && deck.length > 1 && (
                  <Button
                    className="sm:mr-auto"
                    variant="ghost"
                    onClick={() => restart(shuffle(deck))}
                  >
                    <ShuffleIcon />
                    Shuffle
                  </Button>
                )}
                <Button onClick={() => setRevealed(true)}>Reveal answer</Button>
              </>
            )
          ) : (
            <>
              <Button
                variant="ghost"
                className="sm:mr-auto"
                onClick={() => restart(cards)}
              >
                Restart
              </Button>
              <Button
                variant={retry.length ? 'outline' : 'default'}
                onClick={close}
              >
                Done
              </Button>
              {retry.length > 0 && (
                <Button onClick={() => restart(retry)}>
                  Retry missed ({retry.length})
                </Button>
              )}
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
