import type { Config } from '../../shared/types'

const CONFIG_CACHE_KEY = 'orpheus.home.cache.v1'

export function loadCachedConfig(): Config | null {
  try {
    const raw = window.localStorage.getItem(CONFIG_CACHE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Config
    if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.apps) || !Array.isArray(parsed.categories)) {
      return null
    }
    return parsed
  } catch {
    return null
  }
}

export function saveCachedConfig(config: Config): void {
  try {
    window.localStorage.setItem(CONFIG_CACHE_KEY, JSON.stringify(config))
  } catch {
    // Cache is a convenience only; quota errors must never break the UI.
  }
}

export function clearCachedConfig(): void {
  try {
    window.localStorage.removeItem(CONFIG_CACHE_KEY)
  } catch {
    // Ignore.
  }
}
