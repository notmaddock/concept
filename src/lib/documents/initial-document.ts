import { $createParagraphNode, $getRoot } from 'lexical'
import { applyUpdate, encodeStateAsUpdate, XmlText } from 'yjs'
import type { Doc } from 'yjs'
import { createHeadlessEditorSession } from './headless-editor'

let initialUpdate: Uint8Array | undefined

export function initializeDocument(doc: Doc) {
  if (doc.get('root', XmlText).length !== 0) return
  if (!initialUpdate) {
    // Every tab must insert the same CRDT structs, rather than competing paragraphs.
    const session = createHeadlessEditorSession({
      namespace: 'document-seed',
      id: 'seed',
      clientID: 0,
    })
    session.editor.update(
      () => {
        $getRoot().append($createParagraphNode())
      },
      { discrete: true },
    )
    initialUpdate = encodeStateAsUpdate(session.doc)
    session.cleanup()
  }
  applyUpdate(doc, initialUpdate)
}
