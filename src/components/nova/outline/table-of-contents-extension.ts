import { HeadingNode } from '@lexical/rich-text'
import { $insertNodeToNearestRoot } from '@lexical/utils'
import {
  $onUpdate,
  COMMAND_PRIORITY_EDITOR,
  defineExtension,
  mergeRegister,
} from 'lexical'
import { $createTableOfContentsNode } from './TableOfContentsNode'
import { updateDocumentEdit } from '../document-edit'
import { INSERT_TABLE_OF_CONTENTS_COMMAND } from './commands'
import { $persistHeadingIds } from './outline'

export const TableOfContentsExtension = defineExtension({
  name: '@concept/table-of-contents',
  register: (editor) => {
    // Heading ids are document-wide (duplicate text needs a unique suffix), so
    // any heading change persists all of them, at most once per update.
    let persisted = false
    return mergeRegister(
      editor.registerNodeTransform(HeadingNode, () => {
        if (persisted || !editor.isEditable()) return
        persisted = true
        $onUpdate(() => {
          persisted = false
        })
        $persistHeadingIds()
      }),
      editor.registerCommand(
        INSERT_TABLE_OF_CONTENTS_COMMAND,
        () => {
          if (!editor.isEditable()) return false
          updateDocumentEdit(editor, () => {
            $insertNodeToNearestRoot($createTableOfContentsNode())
          })
          return true
        },
        COMMAND_PRIORITY_EDITOR,
      ),
    )
  },
})
