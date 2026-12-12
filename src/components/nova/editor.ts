import { CalloutExtension } from './callouts/commands'
import {
  AutoFocusExtension,
  ClickAfterLastBlockExtension,
  HorizontalRuleExtension,
  SelectBlockExtension,
  TabIndentationExtension,
} from '@lexical/extension'
import { CodeIndentExtension, $isCodeNode } from '@lexical/code'
import { CodePrismExtension, PrismTokenizer } from '@lexical/code-prism'
import { HistoryExtension } from '@lexical/history'
import { CheckListExtension, ListExtension } from '@lexical/list'
import {
  autoLinkEmailMatcher,
  autoLinkUrlMatcher,
  AutoLinkExtension,
  AutoLinkNode,
  LinkExtension,
  LinkNode,
} from '@lexical/link'
import { RichTextExtension } from '@lexical/rich-text'
import { TableExtension } from '@lexical/table'
import {
  COMMAND_PRIORITY_HIGH,
  configExtension,
  defineExtension,
  KEY_ENTER_COMMAND,
  mergeRegister,
} from 'lexical'
import {
  $applyLinkPolicyToNode,
  normalizeLinkUrl,
} from '#/lib/documents/link-policy'
import { documentNodes } from './node-registry'
import { PagesExtension } from './pages'
import { getInitialState } from './initial-state'
import { defaultEditorTheme } from './theme'
import { paragraphDOM } from './paragraph-format'
import { $exitCodeBlockOnEnter } from './plugins/CodePlugin/commands'
import { TableOfContentsExtension } from './outline/table-of-contents-extension'
import { ColumnLayoutExtension } from './columns/column-layout'

export const editorExtension = defineExtension({
  name: '[root]',
  nodes: documentNodes,
  init(config) {
    config.dom = { ...config.dom, ...paragraphDOM }
  },
  register(editor) {
    return mergeRegister(
      editor.registerNodeTransform(LinkNode, $applyLinkPolicyToNode),
      editor.registerNodeTransform(AutoLinkNode, $applyLinkPolicyToNode),
      editor.registerCommand(
        KEY_ENTER_COMMAND,
        (event) => {
          if (!$exitCodeBlockOnEnter()) return false
          event?.preventDefault()
          return true
        },
        COMMAND_PRIORITY_HIGH,
      ),
    )
  },
  dependencies: [
    RichTextExtension,
    CalloutExtension,
    HistoryExtension,
    ListExtension,
    CheckListExtension,
    HorizontalRuleExtension,
    TabIndentationExtension,
    TableExtension,
    TableOfContentsExtension,
    ColumnLayoutExtension,
    configExtension(CodePrismExtension, {
      tokenizer: { ...PrismTokenizer, defaultLanguage: null },
    }),
    configExtension(CodeIndentExtension, {
      escapeWithArrows: true,
      tabSize: 2,
    }),
    configExtension(LinkExtension, {
      validateUrl: (url) => normalizeLinkUrl(url) !== null,
    }),
    configExtension(AutoLinkExtension, {
      matchers: [autoLinkUrlMatcher, autoLinkEmailMatcher],
      excludeParents: [$isCodeNode],
    }),
    ClickAfterLastBlockExtension,
    SelectBlockExtension,
    AutoFocusExtension,
    PagesExtension,
  ],

  $initialEditorState: getInitialState,
  theme: defaultEditorTheme,
})

export const collaborativeEditorExtension = defineExtension({
  ...editorExtension,
  name: '[document]',
  dependencies: editorExtension.dependencies!.filter(
    (dependency) => dependency !== HistoryExtension,
  ),
  $initialEditorState: null,
})
