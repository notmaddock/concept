import { useSyncExternalStore } from 'react'
import { useTheme } from '#/components/theme-provider'

export type ResolvedAppMode = 'light' | 'dark'

const darkSchemeQuery = '(prefers-color-scheme: dark)'

function darkSchemeMedia() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function')
    return null
  return window.matchMedia(darkSchemeQuery)
}

function subscribeToSystemDark(onChange: () => void) {
  const media = darkSchemeMedia()
  if (!media) return () => {}
  media.addEventListener('change', onChange)
  return () => media.removeEventListener('change', onChange)
}

function getSystemDark() {
  return darkSchemeMedia()?.matches ?? false
}

function getServerSystemDark() {
  return false
}

export function useResolvedAppMode(): ResolvedAppMode {
  const { theme } = useTheme()
  // Reading the media query during render avoids the light-mode frame that a
  // false default produced before the first effect on a dark system.
  const systemDark = useSyncExternalStore(
    subscribeToSystemDark,
    getSystemDark,
    getServerSystemDark,
  )
  return theme === 'system' ? (systemDark ? 'dark' : 'light') : theme
}
