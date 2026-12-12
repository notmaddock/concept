import { DownloadIcon, MinusIcon, PlusIcon } from 'lucide-react'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '#/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '#/components/ui/dialog'
import { downloadExport } from '#/lib/documents/export'

async function savePng(image: HTMLImageElement, name: string) {
  await image.decode()
  const { naturalWidth: width, naturalHeight: height } = image
  const scale = Math.min(3, 4096 / Math.max(width, height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(width * scale))
  canvas.height = Math.max(1, Math.round(height * scale))
  const context = canvas.getContext('2d')
  if (!context) throw new Error()
  context.fillStyle = 'white'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(image, 0, 0, canvas.width, canvas.height)
  const content = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve),
  )
  if (!content) throw new Error()
  downloadExport(name, { content, extension: 'png', mime: 'image/png' })
}

export default function FigureDialog({
  src,
  alt,
  title,
  close,
}: {
  src: string
  alt: string
  title: string
  close: () => void
}) {
  const [zoom, setZoom] = useState(1)
  const [saving, setSaving] = useState(false)
  const image = useRef<HTMLImageElement>(null)

  async function download() {
    if (!image.current || saving) return
    setSaving(true)
    try {
      await savePng(image.current, title)
    } catch {
      toast.error('Could not download the image.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <DialogContent className="max-h-[95dvh] gap-4 overflow-y-auto p-4 sm:max-w-[min(92vw,65rem)]">
        <DialogHeader>
          <DialogTitle className="pe-10">{title}</DialogTitle>
        </DialogHeader>
        <div
          tabIndex={0}
          role="region"
          aria-label="Figure"
          className="max-h-[65dvh] min-w-0 overflow-auto rounded-xl bg-white"
        >
          <img
            ref={image}
            src={src}
            alt={alt}
            draggable={false}
            className="block max-w-none"
            style={{ width: zoom * 100 + '%' }}
          />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex gap-1">
            <Button
              variant="outline"
              size="icon-sm"
              aria-label="Zoom out"
              disabled={zoom <= 1}
              onClick={() => setZoom(zoom - 0.5)}
            >
              <MinusIcon />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="w-16 tabular-nums"
              aria-label="Fit width"
              title="Fit width"
              onClick={() => setZoom(1)}
            >
              {zoom * 100}%
            </Button>
            <Button
              variant="outline"
              size="icon-sm"
              aria-label="Zoom in"
              disabled={zoom >= 5}
              onClick={() => setZoom(zoom + 0.5)}
            >
              <PlusIcon />
            </Button>
          </div>
          <Button size="sm" onClick={() => void download()} disabled={saving}>
            <DownloadIcon /> Download PNG
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
