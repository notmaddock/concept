import './notes/notes.css'
import { NotesPlugin } from './notes/NotesPlugin'
import './callouts/callouts.css'
import '#/styles/editor.css'
import './columns/column-layout.css'
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext'
import type { RefCallback, RefObject } from 'react'
import type { LexicalEditor } from 'lexical'
import { PageSetupPlugin } from '#/components/documents/page-setup/PageSetupPlugin'
import { DocumentThemePlugin } from '#/components/documents/theme/DocumentThemePlugin'
import { LexicalExtensionComposer } from '@lexical/react/LexicalExtensionComposer'
import { collaborativeEditorExtension, editorExtension } from './editor'
import { NovaContentEditable } from './NovaContentEditable'
import { useEffect, useState } from 'react'
import { DragPlugin } from './plugins/DragPlugin/DragPlugin'
import { SlashMenuPlugin } from './plugins/SlashMenuPlugin/SlashMenuPlugin'
import { FloatingTextFormatToolbarPlugin } from './plugins/FormatToolbarPlugin/FloatingTextFormatToolbarPlugin'
import { LinkPlugin } from './plugins/LinkPlugin/LinkPlugin'
import { CodeActionMenuPlugin } from './plugins/CodePlugin/CodeActionMenuPlugin'
import { ImagePlugin } from './images/ImagePlugin'
import { ImageClipboardPlugin } from './clipboard/ImageClipboardPlugin'
import type { EditorMode } from './mode'
import { EditorShortcutsPlugin } from './editor-shortcuts'
import { WordCountPlugin } from './statistics/WordCountPlugin'
import { FindPlugin } from './find/FindPlugin'
import { TableControlsPlugin } from './tables/TableControlsPlugin'
import { DocumentOutlinePlugin } from './outline/DocumentOutlinePlugin'
import { HeadingNavigationPlugin } from './outline/HeadingNavigationPlugin'

export type { EditorMode } from './mode'

function EditorRefPlugin({
  editorRef,
}: {
  editorRef:
    RefCallback<LexicalEditor> | RefObject<LexicalEditor | null | undefined>
}) {
  const [editor] = useLexicalComposerContext()
  useEffect(() => {
    if (typeof editorRef === 'function') {
      editorRef(editor)
      return () => {
        editorRef(null)
      }
    } else {
      editorRef.current = editor
      return () => {
        editorRef.current = null
      }
    }
  }, [editor, editorRef])
  return null
}

function EditorModePlugin({ mode }: { mode: EditorMode }) {
  const [editor] = useLexicalComposerContext()
  useEffect(() => {
    editor.setEditable(mode === 'edit')
  }, [editor, mode])
  return null
}

export function Nova({
  collaboration,
  cursorsContainerRef,
  editorRef,
  documentId,
  ready = true,
  mode = 'edit',
  pageSetupOpen = false,
  onPageSetupOpenChange = () => {},
  outlineContainer = null,
  onOutlineClose,
}: {
  editorRef?:
    RefCallback<LexicalEditor> | RefObject<LexicalEditor | null | undefined>
  cursorsContainerRef?: RefObject<HTMLDivElement | null>
  collaboration?: React.ReactNode
  documentId?: string
  ready?: boolean
  mode?: EditorMode
  pageSetupOpen?: boolean
  onPageSetupOpenChange?: (open: boolean) => void
  outlineContainer?: HTMLElement | null
  onOutlineClose?: () => void
}) {
  const [anchorElement, setAnchorElement] = useState<HTMLElement | null>(null)
  const isEditable = mode === 'edit'

  return (
    <LexicalExtensionComposer
      extension={collaboration ? collaborativeEditorExtension : editorExtension}
      contentEditable={null}
    >
      <EditorModePlugin mode={mode} />
      <EditorShortcutsPlugin />
      <WordCountPlugin />
      <NotesPlugin />
      <FindPlugin />
      <HeadingNavigationPlugin ready={ready} documentId={documentId} />
      <DocumentOutlinePlugin
        container={outlineContainer}
        onClose={onOutlineClose}
      />
      <ImagePlugin />
      <ImageClipboardPlugin />
      {editorRef && <EditorRefPlugin editorRef={editorRef} />}
      {/* Flex column so the content root (flex-1) fills the sheet: its
          percentage min-height cannot resolve against this flex-grown
          wrapper. Keep every other in-flow child zero-height — a grid or
          block wrapper would shrink the root back to its text and clicks
          on empty page areas would stop focusing the editor. */}
      <div
        className="relative flex min-h-full w-full grow flex-col"
        ref={setAnchorElement}
      >
        <NovaContentEditable />
        <TableControlsPlugin />
        {cursorsContainerRef && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
            ref={cursorsContainerRef}
          />
        )}
        {collaboration}
        <PageSetupPlugin
          open={isEditable && pageSetupOpen}
          onOpenChange={onPageSetupOpenChange}
        />
        {documentId && (
          <DocumentThemePlugin documentId={documentId} ready={ready} />
        )}

        {isEditable && <SlashMenuPlugin />}
        {isEditable && <LinkPlugin />}
        {isEditable && anchorElement && (
          <DragPlugin anchorElement={anchorElement} />
        )}
        {anchorElement && (
          <CodeActionMenuPlugin anchorElement={anchorElement} />
        )}
        {isEditable && <FloatingTextFormatToolbarPlugin />}
      </div>
    </LexicalExtensionComposer>
  )
}
