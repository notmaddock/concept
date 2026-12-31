import { createEditor } from 'lexical'
import type { Klass, LexicalNode } from 'lexical'
import { createYjsBinding, syncLexicalUpdateToYjs } from '@lexical/yjs'
import { Doc } from 'yjs'
import { LocalProvider } from './local-provider'

export function createHeadlessEditorSession(options: {
  namespace: string
  id: string
  nodes?: ReadonlyArray<Klass<LexicalNode>>
  clientID?: number
}) {
  const doc = new Doc()
  if (options.clientID !== undefined) doc.clientID = options.clientID
  const editor = createEditor({
    namespace: options.namespace,
    nodes: options.nodes,
    onError: (error) => {
      throw error
    },
  })
  const provider = new LocalProvider(options.id, doc, {
    whenSynced: Promise.resolve(),
    destroy: async () => {},
  })
  const binding = createYjsBinding({
    editor,
    id: options.id,
    doc,
    docMap: new Map([[options.id, doc]]),
  })
  const unregister = editor.registerUpdateListener(
    ({
      prevEditorState,
      editorState,
      dirtyElements,
      dirtyLeaves,
      normalizedNodes,
      tags,
    }) => {
      syncLexicalUpdateToYjs(
        binding,
        provider,
        prevEditorState,
        editorState,
        dirtyElements,
        dirtyLeaves,
        normalizedNodes,
        tags,
      )
    },
  )
  return {
    editor,
    doc,
    cleanup() {
      unregister()
      provider.destroy()
      binding.root.destroy(binding)
      doc.destroy()
    },
  }
}
