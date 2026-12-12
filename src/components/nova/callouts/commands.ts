import { $setBlocksType } from '@lexical/selection'
import {
  $getSelection,
  $isRangeSelection,
  createCommand,
  COMMAND_PRIORITY_EDITOR,
  defineExtension,
} from 'lexical'
import {
  CircleAlertIcon,
  InfoIcon,
  LightbulbIcon,
  OctagonAlertIcon,
  TriangleAlertIcon,
} from 'lucide-react'
import { $createCalloutNode } from './CalloutNode'
import type { CalloutType } from './CalloutNode'
import { updateDocumentEdit } from '../document-edit'

export const calloutIcons = {
  Note: InfoIcon,
  Tip: LightbulbIcon,
  Important: CircleAlertIcon,
  Warning: TriangleAlertIcon,
  Caution: OctagonAlertIcon,
} satisfies Record<CalloutType, typeof InfoIcon>

export const SET_CALLOUT_COMMAND = createCommand<CalloutType>('SET_CALLOUT')

export const CalloutExtension = defineExtension({
  name: '@concept/callouts',
  register: (editor) =>
    editor.registerCommand(
      SET_CALLOUT_COMMAND,
      (kind) => {
        if (!editor.isEditable()) return false
        updateDocumentEdit(editor, () => {
          const selection = $getSelection()
          if ($isRangeSelection(selection))
            $setBlocksType(selection, () => $createCalloutNode(kind))
        })
        return true
      },
      COMMAND_PRIORITY_EDITOR,
    ),
})
