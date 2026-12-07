import type { Settings } from '../../shared/types'

/**
 * The whole visual system is driven by CSS custom properties and data
 * attributes on <html>. Applying a Settings object is therefore a pure DOM
 * operation used both by the app shell and by the live settings preview.
 */
export function applySettings(settings: Settings): void {
  const root = document.documentElement
  const { appearance, layout } = settings
  root.dataset.theme = appearance.theme
  root.dataset.background = appearance.background
  root.dataset.density = appearance.density
  root.dataset.tileSize = appearance.tileSize
  root.dataset.columns = String(layout.columns)
  root.dataset.contentWidth = layout.contentWidth
  root.dataset.animations = appearance.animations ? 'on' : 'off'
  root.style.setProperty('--radius', `${appearance.radius}px`)
  root.style.setProperty('--surface-alpha', String(appearance.surfaceOpacity))
  root.style.setProperty('--font-scale', String(appearance.fontScale))
}
