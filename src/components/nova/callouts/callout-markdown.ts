import { $generateNodesFromMarkdownString } from '@lexical/markdown'
import type {
  MultilineElementTransformer,
  Transformer,
} from '@lexical/markdown'
import { $createLineBreakNode, $isElementNode } from 'lexical'
import { $createCalloutNode, CalloutNode, parseCallout } from './CalloutNode'

export function createCalloutMarkdown(
  transformers: () => Transformer[],
): MultilineElementTransformer {
  return {
    type: 'multiline-element',
    dependencies: [CalloutNode],
    regExpStart: /^>\s*\[!(\w+)\]\s*$/,
    replace: () => false,
    handleImportAfterStartMatch({
      lines,
      rootNode,
      startLineIndex,
      startMatch,
    }) {
      const kind = parseCallout(startMatch[1])
      if (!kind) return null
      const inline = transformers().filter(
        ({ type }) => type === 'text-format' || type === 'text-match',
      )
      const callout = $createCalloutNode(kind)
      let end = startLineIndex
      while (lines.at(end + 1)?.startsWith('>')) {
        if (end !== startLineIndex) callout.append($createLineBreakNode())
        const line = lines[++end].replace(/^> ?/, '')
        for (const paragraph of $generateNodesFromMarkdownString(
          line,
          inline,
        )) {
          if ($isElementNode(paragraph))
            callout.append(...paragraph.getChildren())
        }
      }
      rootNode.append(callout)
      return [true, end]
    },
    export(node, children) {
      if (!(node instanceof CalloutNode)) return null
      return `> [!${node.getKind().toUpperCase()}]\n> ${children(node).replace(/\n/g, '\n> ')}`
    },
  }
}
