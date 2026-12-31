import { $getRoot, $isElementNode } from 'lexical'
import type { LexicalNode } from 'lexical'
import { $isLinkNode } from '@lexical/link'

const allowedProtocols: Record<string, true> = {
  'http:': true,
  'https:': true,
  'mailto:': true,
  'tel:': true,
}
const externalRel = ['noopener', 'noreferrer', 'nofollow']

export function normalizeLinkUrl(input: string): string | null {
  const trimmed = input.trim()
  // Phone numbers are commonly written with spaces; other schemes reject them.
  const value = /^tel:/i.test(trimmed) ? trimmed.replace(/\s+/g, '') : trimmed
  if (!value || /\s/.test(value)) return null
  const parse = (candidate: string): string | null => {
    let parsed: URL
    try {
      parsed = new URL(candidate)
    } catch {
      return null
    }
    return Object.hasOwn(allowedProtocols, parsed.protocol) ? candidate : null
  }
  // Only allowlisted schemes are kept verbatim. Schemeless inputs and
  // host:port forms (localhost:3000) are retried as https URLs; inputs
  // that already name an authority (scheme://...) never get a prefix.
  const verbatim = parse(value)
  if (verbatim) return verbatim
  if (value.includes('://')) return null
  return parse(`https://${value}`)
}

export function isExternalLink(url: string): boolean {
  try {
    const protocol = new URL(url).protocol
    return protocol === 'http:' || protocol === 'https:'
  } catch {
    return false
  }
}

export function linkAttributes(url: string): { target?: string; rel?: string } {
  return isExternalLink(url)
    ? { target: '_blank', rel: 'noopener noreferrer nofollow' }
    : {}
}

export function $applyLinkPolicyToNode(node: LexicalNode): string | null {
  if (!$isLinkNode(node)) return null
  const normalized = normalizeLinkUrl(node.getURL())
  if (!normalized) return null
  if (node.getURL() !== normalized) {
    node.setURL(normalized)
  }
  // normalizeLinkUrl validates the scheme with URL but keeps the candidate
  // verbatim, so the scheme can be uppercase (HTTPS://) or slash-less
  // (http:/example.com). Match it case-insensitively like isExternalLink
  // instead of re-parsing the URL just to read its scheme.
  if (!/^https?:/i.test(normalized)) return normalized
  if (node.getTarget() !== '_blank') node.setTarget('_blank')
  const tokens = (node.getRel() ?? '').split(/\s+/).filter(Boolean)
  if (!externalRel.every((token) => tokens.includes(token)))
    node.setRel([...new Set([...tokens, ...externalRel])].join(' '))
  return normalized
}

export function $applyLinkPolicy() {
  const visit = (node: LexicalNode) => {
    if ($isLinkNode(node)) {
      if (!$applyLinkPolicyToNode(node)) {
        const children = node.getChildren()
        for (const child of children) node.insertBefore(child)
        node.remove()
        return
      }
    }
    if ($isElementNode(node)) node.getChildren().forEach(visit)
  }
  visit($getRoot())
}
