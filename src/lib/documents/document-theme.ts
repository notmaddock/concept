import { $getRoot, $getState, $setState, createState } from 'lexical'
import { DEFAULT_DOCUMENT_THEME_ID, documentThemeIds } from './document-themes'
import { createListenerSet } from '#/lib/listener'

export const documentThemeState = createState('documentTheme', {
  parse(value: unknown): string {
    return typeof value === 'string' && documentThemeIds.has(value)
      ? value
      : DEFAULT_DOCUMENT_THEME_ID
  },
})

export function $getDocumentTheme() {
  return $getState($getRoot(), documentThemeState)
}

export function $setDocumentTheme(id: string) {
  $setState($getRoot(), documentThemeState, id)
}

const themes = new Map<string, string>()
const listeners = new Map<string, ReturnType<typeof createListenerSet>>()

export function getDocumentTheme(id: string) {
  return themes.get(id) ?? DEFAULT_DOCUMENT_THEME_ID
}

export function subscribeDocumentTheme(id: string, listener: () => void) {
  let set = listeners.get(id)
  if (!set) {
    set = createListenerSet()
    listeners.set(id, set)
  }
  const unsubscribe = set.subscribe(listener)
  return () => {
    unsubscribe()
    // A listener that unsubscribes twice would otherwise delete the set that
    // replaced this one, silencing every later subscriber for the document.
    if (set.size === 0 && listeners.get(id) === set) listeners.delete(id)
  }
}

function notify(id: string) {
  listeners.get(id)?.notify()
}

export function publishDocumentTheme(id: string, themeId: string) {
  if (themes.get(id) === themeId) return
  themes.set(id, themeId)
  notify(id)
}

export function clearDocumentTheme(id: string) {
  if (themes.delete(id)) notify(id)
}
