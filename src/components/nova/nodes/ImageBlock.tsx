import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent } from 'react'
import {
  AlignCenterIcon,
  AlignLeftIcon,
  AlignRightIcon,
  ImageIcon,
  Trash2Icon,
} from 'lucide-react'
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext'
import { useLexicalNodeSelection } from '@lexical/react/useLexicalNodeSelection'
import { useLexicalEditable } from '@lexical/react/useLexicalEditable'
import {
  $createParagraphNode,
  $getNodeByKey,
  HISTORY_PUSH_TAG,
  SKIP_DOM_SELECTION_TAG,
} from 'lexical'
import type { NodeKey } from 'lexical'
import {
  imageDimensionLimit,
  imageMinimumDisplayWidth,
} from '#/lib/documents/image-schema'
import type { ImageSource } from '#/lib/documents/image-schema'
import { Button } from '#/components/ui/button'
import {
  ContextMenu,
  ContextMenuTrigger,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubTrigger,
  ContextMenuSubContent,
} from '#/components/ui/context-menu'
import { ImageOptionsDialog } from '../images/ImageOptionsDialog'
import { useDocumentAsset } from '../media/use-document-asset'
import { useDocumentMedia } from '../media/document-media-context'
import { useRenderableImage } from '../images/use-renderable-image'
import { updateDocumentEdit } from '../document-edit'
import { REPLACE_IMAGE_COMMAND } from '../images/commands'
import { $isImageNode } from './ImageNode'
import type { ImageNode } from './ImageNode'

function stopsEditorKeyboard(event: ReactKeyboardEvent): boolean {
  if (event.metaKey || event.ctrlKey || event.altKey) return false
  return (
    event.key === 'Enter' ||
    event.key === ' ' ||
    event.key === 'ArrowLeft' ||
    event.key === 'ArrowRight'
  )
}

const resizeCorners = [
  {
    name: 'top left',
    position:
      'top-0 left-0 -translate-x-1/2 -translate-y-1/2 cursor-nwse-resize',
    direction: -1,
  },
  {
    name: 'top right',
    position:
      'top-0 right-0 translate-x-1/2 -translate-y-1/2 cursor-nesw-resize',
    direction: 1,
  },
  {
    name: 'bottom left',
    position:
      'bottom-0 left-0 -translate-x-1/2 translate-y-1/2 cursor-nesw-resize',
    direction: -1,
  },
  {
    name: 'bottom right',
    position:
      'bottom-0 right-0 translate-x-1/2 translate-y-1/2 cursor-nwse-resize',
    direction: 1,
  },
] as const

export function ImageBlock({
  nodeKey,
  source,
  altText,
  displayWidth,
  alignment = 'left',
}: {
  nodeKey: NodeKey
  source: ImageSource
  altText: string
  displayWidth: number | null
  alignment?: 'left' | 'center' | 'right'
}) {
  const [editor] = useLexicalComposerContext()
  const editable = useLexicalEditable()
  const media = useDocumentMedia()
  const [selected, setSelected, clearSelection] =
    useLexicalNodeSelection(nodeKey)
  const { state: resolution, retry } = useDocumentAsset(source.assetId)
  const { url, failure } = useRenderableImage(
    resolution.state === 'available' ? resolution.blob : undefined,
    source,
  )
  const [optionsOpen, setOptionsOpen] = useState(false)
  const [failed, setFailed] = useState(false)
  const [preview, setPreview] = useState<number>()
  const blockRef = useRef<HTMLDivElement>(null)
  const cancelGesture = useRef<(() => void) | null>(null)
  useEffect(() => {
    setFailed(false)
  }, [url])
  useEffect(() => {
    if (!editable) cancelGesture.current?.()
    return () => cancelGesture.current?.()
  }, [editable])
  const canEdit = editable && Boolean(media?.canEdit())
  function mutate(change: (node: ImageNode) => void) {
    if (!editor.isEditable() || !media?.canEdit()) return
    updateDocumentEdit(
      editor,
      () => {
        const node = $getNodeByKey(nodeKey)
        if ($isImageNode(node)) change(node)
      },
      optionsOpen ? { tag: [HISTORY_PUSH_TAG, SKIP_DOM_SELECTION_TAG] } : {},
    )
  }
  const available = url && !failed && !failure
  const status =
    failed || failure
      ? 'Image cannot be decoded'
      : resolution.state === 'unavailable'
        ? 'Image unavailable'
        : 'Loading image'
  return (
    <div className="my-3 max-w-full" contentEditable={false}>
      <ContextMenu>
        <div
          ref={blockRef}
          className="relative max-w-full"
          style={{
            width: preview ?? displayWidth ?? source.intrinsicWidth,
            maxWidth: '100%',
            marginLeft: alignment === 'left' ? 0 : 'auto',
            marginRight: alignment === 'right' ? 0 : 'auto',
            ...(available
              ? {
                  aspectRatio: `${source.intrinsicWidth} / ${source.intrinsicHeight}`,
                }
              : {}),
          }}
        >
          <ContextMenuTrigger
            render={<div />}
            role="button"
            tabIndex={0}
            aria-label={altText ? `Image: ${altText}` : 'Image'}
            aria-pressed={selected}
            className={`block w-full outline-offset-[-0.5px] ${available ? 'h-full' : ''} ${selected ? 'outline-1 outline-primary' : ''}`}
            onClick={(event) => {
              event.preventDefault()
              clearSelection()
              setSelected(true)
            }}
            onKeyDown={(event) => {
              if (event.target !== event.currentTarget) return
              if (event.key === 'Enter' && canEdit) {
                event.preventDefault()
                event.stopPropagation()
                mutate((node) => {
                  const paragraph = $createParagraphNode()
                  node.insertAfter(paragraph)
                  paragraph.selectStart()
                })
                editor.focus()
                return
              }
              if (event.key === ' ') {
                event.preventDefault()
                event.stopPropagation()
                clearSelection()
                setSelected(true)
              }
            }}
          >
            {available ? (
              <img
                src={url}
                alt={altText}
                draggable={false}
                className="block h-full w-full object-contain"
                onError={() => setFailed(true)}
                onLoad={(event) => {
                  const image = event.currentTarget
                  if (
                    image.naturalWidth !== source.intrinsicWidth ||
                    image.naturalHeight !== source.intrinsicHeight
                  )
                    setFailed(true)
                }}
              />
            ) : (
              <div
                className="flex min-h-16 w-full items-center justify-center rounded bg-muted p-3 text-sm text-muted-foreground"
                role="status"
              >
                <span>
                  {status}
                  {altText ? `: ${altText}` : ''}
                </span>
              </div>
            )}
          </ContextMenuTrigger>
          {!available && resolution.state === 'unavailable' && (
            <div className="mt-2 flex justify-center">
              <Button
                variant="ghost"
                size="sm"
                onKeyDown={(event) => {
                  if (stopsEditorKeyboard(event)) event.stopPropagation()
                }}
                onClick={(event) => {
                  event.stopPropagation()
                  void retry()
                }}
              >
                Retry
              </Button>
            </div>
          )}
          {selected &&
            canEdit &&
            resizeCorners.map((corner) => (
              <button
                key={corner.name}
                type="button"
                aria-label={`Resize image from ${corner.name}`}
                className={`absolute size-3 rounded-none border-0 bg-primary touch-none ${corner.position}`}
                onPointerDown={(event) => {
                  event.preventDefault()
                  event.stopPropagation()
                  cancelGesture.current?.()
                  const startX = event.clientX
                  const initialWidth =
                    blockRef.current?.getBoundingClientRect().width ??
                    source.intrinsicWidth
                  let width = initialWidth
                  let didMove = false
                  const maxWidth =
                    blockRef.current?.parentElement?.clientWidth ?? initialWidth
                  const cleanup = () => {
                    window.removeEventListener('pointermove', move)
                    window.removeEventListener('pointerup', finish)
                    window.removeEventListener('pointercancel', cancel)
                    window.removeEventListener('keydown', key)
                    setPreview(undefined)
                    cancelGesture.current = null
                  }
                  const move = (pointer: PointerEvent) => {
                    if (pointer.clientX !== startX) {
                      didMove = true
                    }
                    if (!didMove) return
                    width = Math.max(
                      imageMinimumDisplayWidth,
                      Math.min(
                        maxWidth,
                        initialWidth +
                          (pointer.clientX - startX) * corner.direction,
                      ),
                    )
                    setPreview(width)
                  }
                  const finish = () => {
                    cleanup()
                    if (!didMove) return
                    mutate((node) => node.setDisplayWidth(width))
                  }
                  const cancel = () => cleanup()
                  const key = (keyboard: KeyboardEvent) => {
                    if (keyboard.key === 'Escape') {
                      keyboard.preventDefault()
                      cancel()
                    }
                  }
                  cancelGesture.current = cancel
                  window.addEventListener('pointermove', move)
                  window.addEventListener('pointerup', finish)
                  window.addEventListener('pointercancel', cancel)
                  window.addEventListener('keydown', key)
                }}
                onKeyDown={(event) => {
                  if (stopsEditorKeyboard(event)) event.stopPropagation()
                  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                    event.preventDefault()
                    const rectWidth =
                      blockRef.current?.getBoundingClientRect().width
                    const visibleWidth =
                      rectWidth !== undefined && rectWidth > 0
                        ? rectWidth
                        : source.intrinsicWidth
                    const containerWidth =
                      blockRef.current?.parentElement?.clientWidth
                    const maxWidth =
                      containerWidth !== undefined && containerWidth > 0
                        ? Math.min(imageDimensionLimit, containerWidth)
                        : imageDimensionLimit
                    mutate((node) => {
                      const currentWidth =
                        node.getDisplayWidth() ?? visibleWidth
                      const delta = event.key === 'ArrowRight' ? 10 : -10
                      node.setDisplayWidth(
                        Math.min(
                          maxWidth,
                          Math.max(
                            imageMinimumDisplayWidth,
                            Math.round(currentWidth + delta),
                          ),
                        ),
                      )
                    })
                  }
                }}
              />
            ))}
        </div>
        <ContextMenuContent>
          <ContextMenuItem onClick={() => setOptionsOpen(true)}>
            <ImageIcon aria-hidden="true" />
            Image Options
          </ContextMenuItem>
          {canEdit && (
            <>
              <ContextMenuSeparator />
              <ContextMenuSub>
                <ContextMenuSubTrigger className="gap-2">
                  <AlignCenterIcon aria-hidden="true" />
                  Align image
                </ContextMenuSubTrigger>
                <ContextMenuSubContent>
                  <ContextMenuRadioGroup
                    aria-label="Image alignment"
                    value={alignment}
                    onValueChange={(value) => {
                      if (
                        value === 'left' ||
                        value === 'center' ||
                        value === 'right'
                      )
                        mutate((node) => node.setAlignment(value))
                    }}
                  >
                    <ContextMenuRadioItem value="left">
                      <AlignLeftIcon aria-hidden="true" />
                      Align left
                    </ContextMenuRadioItem>
                    <ContextMenuRadioItem value="center">
                      <AlignCenterIcon aria-hidden="true" />
                      Align center
                    </ContextMenuRadioItem>
                    <ContextMenuRadioItem value="right">
                      <AlignRightIcon aria-hidden="true" />
                      Align right
                    </ContextMenuRadioItem>
                  </ContextMenuRadioGroup>
                </ContextMenuSubContent>
              </ContextMenuSub>
              <ContextMenuSeparator />
              <ContextMenuItem
                variant="destructive"
                onClick={() => {
                  mutate((node) => {
                    node.selectNext()
                    node.remove()
                  })
                  editor.focus()
                }}
              >
                <Trash2Icon aria-hidden="true" />
                Delete image
              </ContextMenuItem>
            </>
          )}
        </ContextMenuContent>
      </ContextMenu>
      <ImageOptionsDialog
        open={optionsOpen}
        onOpenChange={setOptionsOpen}
        source={source}
        altText={altText}
        displayWidth={displayWidth}
        byteLength={
          resolution.state === 'available' ? resolution.blob.size : undefined
        }
        canEdit={canEdit}
        mutate={mutate}
        onReplace={() => {
          setOptionsOpen(false)
          if (editor.isEditable() && media?.canEdit())
            editor.dispatchCommand(REPLACE_IMAGE_COMMAND, nodeKey)
        }}
      />
    </div>
  )
}
