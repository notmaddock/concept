import { InlineNoteNode, BlockNoteNode } from './notes/NoteNode'
import { CalloutNode } from './callouts/CalloutNode'
import { CodeHighlightNode, CodeNode } from '@lexical/code'
import { HorizontalRuleNode } from '@lexical/extension'
import { AutoLinkNode, LinkNode } from '@lexical/link'
import { ListItemNode, ListNode } from '@lexical/list'
import { HeadingNode, QuoteNode } from '@lexical/rich-text'
import { TableCellNode, TableNode, TableRowNode } from '@lexical/table'
import type { Klass, LexicalNode } from 'lexical'
import { ImageNode } from './nodes/ImageNode'
import { PageBreakNode } from './pages/PageBreakNode'
import { PageContentNode } from './pages/PageContentNode'
import { PageNode } from './pages/PageNode'
import { TableOfContentsNode } from './outline/TableOfContentsNode'
import { ColumnLayoutNode, ColumnNode } from './columns/ColumnLayoutNode'

export const documentNodes: Array<Klass<LexicalNode>> = [
  HeadingNode,
  QuoteNode,
  CalloutNode,
  InlineNoteNode,
  BlockNoteNode,
  ListNode,
  ListItemNode,
  HorizontalRuleNode,
  CodeNode,
  CodeHighlightNode,
  LinkNode,
  AutoLinkNode,
  ImageNode,
  PageNode,
  PageContentNode,
  PageBreakNode,
  TableNode,
  TableRowNode,
  TableCellNode,
  TableOfContentsNode,
  ColumnLayoutNode,
  ColumnNode,
]
