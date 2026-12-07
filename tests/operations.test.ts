import { describe, expect, it } from 'vitest'
import { createSeedConfig } from '../shared/defaults'
import {
  addApp,
  addCategory,
  appsInCategory,
  countPinned,
  findApp,
  findCategory,
  moveAppWithinCategory,
  moveCategory,
  newId,
  removeApp,
  removeCategory,
  reorderApp,
  reorderAppBefore,
  reorderCategory,
  togglePinned,
  updateApp,
  updateCategory,
  updateSettings,
} from '../shared/operations'
import { DEFAULT_SETTINGS } from '../shared/defaults'

describe('ids', () => {
  it('creates prefixed unique ids', () => {
    const first = newId('app')
    const second = newId('app')
    expect(first.startsWith('app-')).toBe(true)
    expect(first).not.toBe(second)
    expect(newId('cat').startsWith('cat-')).toBe(true)
  })
})

describe('categories', () => {
  it('adds, renames and reorders categories', () => {
    const seed = createSeedConfig()
    const { config, category } = addCategory(seed, { name: '  Игры  ', icon: 'Gamepad2' })
    expect(category.name).toBe('Игры')
    expect(config.categories).toHaveLength(seed.categories.length + 1)
    expect(findCategory(config, category.id)?.icon).toBe('Gamepad2')

    const renamed = updateCategory(config, category.id, { name: 'Игры и развлечения' })
    expect(findCategory(renamed, category.id)?.name).toBe('Игры и развлечения')

    const moved = moveCategory(renamed, category.id, -1)
    expect(moved.categories.at(-2)?.id).toBe(category.id)

    const reordered = reorderCategory(moved, category.id, 'cat-music', 'before')
    expect(reordered.categories[0]?.id).toBe(category.id)
  })

  it('moves apps when deleting a category', () => {
    const seed = createSeedConfig()
    const moved = removeCategory(seed, 'cat-music', 'cat-files')
    expect(findCategory(moved, 'cat-music')).toBeUndefined()
    expect(moved.apps.filter((app) => app.categoryId === 'cat-music')).toHaveLength(0)
    expect(appsInCategory(moved, 'cat-files').length).toBe(seed.apps.filter((app) => app.categoryId === 'cat-files').length + 3)
  })

  it('deletes apps together with the category by default', () => {
    const seed = createSeedConfig()
    const removed = removeCategory(seed, 'cat-photos')
    expect(findCategory(removed, 'cat-photos')).toBeUndefined()
    expect(removed.apps.some((app) => app.categoryId === 'cat-photos')).toBe(false)
  })

  it('ignores invalid move targets and unknown categories', () => {
    const seed = createSeedConfig()
    expect(removeCategory(seed, 'missing')).toBe(seed)
    expect(removeCategory(seed, 'cat-photos', 'missing')).toBe(seed)
    expect(removeCategory(seed, 'cat-photos', 'cat-photos')).toBe(seed)
    expect(moveCategory(seed, 'cat-music', -1)).toBe(seed)
    expect(moveCategory(seed, 'missing', 1)).toBe(seed)
  })
})

describe('apps', () => {
  it('adds apps with defaults and trims input', () => {
    const seed = createSeedConfig()
    const { config, app } = addApp(seed, {
      name: '  Jellyfin  ',
      description: '  Медиа  ',
      url: '  https://example.com  ',
      categoryId: 'cat-music',
      icon: { kind: 'lucide', name: 'Film' },
    })
    expect(app.name).toBe('Jellyfin')
    expect(app.description).toBe('Медиа')
    expect(app.url).toBe('https://example.com')
    expect(app.size).toBe('standard')
    expect(app.newTab).toBe('inherit')
    expect(app.pinned).toBe(false)
    expect(findApp(config, app.id)).toBeDefined()
  })

  it('updates, pins and removes apps', () => {
    const seed = createSeedConfig()
    const target = seed.apps.find((app) => !app.pinned)!
    const pinned = togglePinned(seed, target.id)
    expect(findApp(pinned, target.id)?.pinned).toBe(true)
    expect(countPinned(pinned)).toBe(countPinned(seed) + 1)

    const updated = updateApp(seed, 'app-navidrome', { name: 'Navidrome Music' })
    expect(findApp(updated, 'app-navidrome')?.name).toBe('Navidrome Music')

    const removed = removeApp(seed, target.id)
    expect(findApp(removed, target.id)).toBeUndefined()
    expect(removed.apps).toHaveLength(seed.apps.length - 1)
  })

  it('reorders apps inside a category', () => {
    const seed = createSeedConfig()
    const music = appsInCategory(seed, 'cat-music').map((app) => app.id)
    const moved = moveAppWithinCategory(seed, music[2]!, -1)
    expect(appsInCategory(moved, 'cat-music').map((app) => app.id)).toEqual([music[0], music[2], music[1]])

    const atEdge = moveAppWithinCategory(seed, music[0]!, -1)
    expect(atEdge).toBe(seed)
  })

  it('moves apps between categories with reorderAppBefore', () => {
    const seed = createSeedConfig()
    const moved = reorderAppBefore(seed, 'app-tagr', 'app-immich', 'after')
    const photos = appsInCategory(moved, 'cat-photos').map((app) => app.id)
    expect(photos).toContain('app-tagr')
    expect(photos.indexOf('app-tagr')).toBe(photos.indexOf('app-immich') + 1)
    expect(appsInCategory(moved, 'cat-music').some((app) => app.id === 'app-tagr')).toBe(false)
  })

  it('supports explicit reorderApp indexes', () => {
    const seed = createSeedConfig()
    const moved = reorderApp(seed, 'app-tagr', 'cat-files', 0)
    expect(appsInCategory(moved, 'cat-files')[0]?.id).toBe('app-tagr')
    const clamped = reorderApp(seed, 'app-tagr', 'cat-files', 99)
    expect(appsInCategory(clamped, 'cat-files').at(-1)?.id).toBe('app-tagr')
  })

  it('ignores invalid app operations', () => {
    const seed = createSeedConfig()
    expect(reorderApp(seed, 'missing', 'cat-music', 0)).toBe(seed)
    expect(reorderApp(seed, 'app-tagr', 'missing', 0)).toBe(seed)
    expect(reorderAppBefore(seed, 'app-tagr', 'app-tagr', 'before')).toBe(seed)
    expect(reorderAppBefore(seed, 'missing', 'app-tagr', 'before')).toBe(seed)
    expect(togglePinned(seed, 'missing')).toBe(seed)
  })
})

describe('settings', () => {
  it('replaces settings and touches updatedAt', () => {
    const seed = { ...createSeedConfig(), updatedAt: '2000-01-01T00:00:00.000Z' }
    const next = updateSettings(seed, { ...DEFAULT_SETTINGS, appearance: { ...DEFAULT_SETTINGS.appearance, theme: 'amethyst' } })
    expect(next.settings.appearance.theme).toBe('amethyst')
    expect(next.updatedAt).not.toBe(seed.updatedAt)
  })
})
