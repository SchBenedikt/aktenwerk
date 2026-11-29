export type ThemeChoice = 'auto' | 'light' | 'dark'
export type ResolvedTheme = 'light' | 'dark'

const STORAGE_KEY = 'aktenwerk-theme'
const DARK_QUERY = '(prefers-color-scheme: dark)'
const THEME_COLORS: Record<ResolvedTheme, string> = { light: '#34483b', dark: '#141619' }
const THEME_LABELS: Record<ThemeChoice, string> = { auto: 'System', light: 'Hell', dark: 'Dunkel' }

export const themeLabel = (choice: ThemeChoice) => THEME_LABELS[choice]

export function readThemeChoice(): ThemeChoice {
  try {
    const stored = localStorage.getItem(STORAGE_KEY)
    return stored === 'light' || stored === 'dark' || stored === 'auto' ? stored : 'auto'
  } catch {
    return 'auto'
  }
}

function systemTheme(): ResolvedTheme {
  return typeof matchMedia === 'function' && matchMedia(DARK_QUERY).matches ? 'dark' : 'light'
}

export function resolveTheme(choice: ThemeChoice): ResolvedTheme {
  return choice === 'auto' ? systemTheme() : choice
}

export function applyTheme(choice: ThemeChoice): ResolvedTheme {
  const resolved = resolveTheme(choice)
  const root = document.documentElement
  root.dataset.theme = resolved
  root.style.colorScheme = resolved
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLORS[resolved])
  return resolved
}

export function storeThemeChoice(choice: ThemeChoice) {
  try { localStorage.setItem(STORAGE_KEY, choice) } catch { /* private mode: theme stays session-only */ }
}

/** Applies the stored choice and keeps "auto" in sync with the operating system. */
export function initTheme(): () => void {
  applyTheme(readThemeChoice())
  if (typeof matchMedia !== 'function') return () => {}
  const media = matchMedia(DARK_QUERY)
  const onChange = () => { if (readThemeChoice() === 'auto') applyTheme('auto') }
  media.addEventListener('change', onChange)
  return () => media.removeEventListener('change', onChange)
}
