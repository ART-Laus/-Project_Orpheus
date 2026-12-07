import type { AppEntry, Category, Config, IconName, Settings } from './types'

function nowIso(): string {
  return new Date().toISOString()
}

export function newId(prefix: 'app' | 'cat'): string {
  const uuid = globalThis.crypto?.randomUUID?.()
  if (uuid) return `${prefix}-${uuid}`
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

function touch(config: Config): Config {
  return { ...config, updatedAt: nowIso() }
}

export function appsInCategory(config: Config, categoryId: string): AppEntry[] {
  return config.apps.filter((app) => app.categoryId === categoryId)
}

export function findApp(config: Config, appId: string): AppEntry | undefined {
  return config.apps.find((app) => app.id === appId)
}

export function findCategory(config: Config, categoryId: string): Category | undefined {
  return config.categories.find((category) => category.id === categoryId)
}

export function addCategory(
  config: Config,
  input: { name: string; icon?: IconName | null; accent?: string | null },
): { config: Config; category: Category } {
  const category: Category = {
    id: newId('cat'),
    name: input.name.trim(),
    icon: input.icon ?? null,
    accent: input.accent ?? null,
  }
  return {
    config: touch({ ...config, categories: [...config.categories, category] }),
    category,
  }
}

export function updateCategory(
  config: Config,
  categoryId: string,
  patch: Partial<Pick<Category, 'name' | 'icon' | 'accent'>>,
): Config {
  return touch({
    ...config,
    categories: config.categories.map((category) =>
      category.id === categoryId ? { ...category, ...patch } : category,
    ),
  })
}

export function removeCategory(config: Config, categoryId: string, moveAppsToId?: string | null): Config {
  if (!findCategory(config, categoryId)) return config
  if (moveAppsToId && (moveAppsToId === categoryId || !findCategory(config, moveAppsToId))) {
    return config
  }
  const categories = config.categories.filter((category) => category.id !== categoryId)
  const apps = moveAppsToId
    ? config.apps.map((app) => (app.categoryId === categoryId ? { ...app, categoryId: moveAppsToId } : app))
    : config.apps.filter((app) => app.categoryId !== categoryId)
  return touch({ ...config, categories, apps })
}

export function moveCategory(config: Config, categoryId: string, direction: -1 | 1): Config {
  const index = config.categories.findIndex((category) => category.id === categoryId)
  const target = index + direction
  if (index < 0 || target < 0 || target >= config.categories.length) return config
  const categories = [...config.categories]
  const [item] = categories.splice(index, 1)
  categories.splice(target, 0, item!)
  return touch({ ...config, categories })
}

export function reorderCategory(config: Config, draggedId: string, targetId: string, position: 'before' | 'after'): Config {
  if (draggedId === targetId) return config
  const from = config.categories.findIndex((category) => category.id === draggedId)
  const target = config.categories.findIndex((category) => category.id === targetId)
  if (from < 0 || target < 0) return config
  const categories = [...config.categories]
  const [item] = categories.splice(from, 1)
  const targetIndex = categories.findIndex((category) => category.id === targetId)
  const insertAt = position === 'after' ? targetIndex + 1 : targetIndex
  categories.splice(insertAt, 0, item!)
  return touch({ ...config, categories })
}

export type NewAppInput = Omit<AppEntry, 'id' | 'newTab' | 'size' | 'pinned' | 'checkStatus' | 'healthUrl' | 'description' | 'accent'> & {
  description?: string
  accent?: string | null
  newTab?: AppEntry['newTab']
  size?: AppEntry['size']
  pinned?: boolean
  checkStatus?: boolean
  healthUrl?: string
}

export function addApp(config: Config, input: NewAppInput): { config: Config; app: AppEntry } {
  const app: AppEntry = {
    id: newId('app'),
    name: input.name.trim(),
    description: input.description?.trim() ?? '',
    url: input.url.trim(),
    categoryId: input.categoryId,
    icon: input.icon,
    accent: input.accent ?? null,
    size: input.size ?? 'standard',
    newTab: input.newTab ?? 'inherit',
    pinned: input.pinned ?? false,
    checkStatus: input.checkStatus ?? false,
    healthUrl: input.healthUrl?.trim() ?? '',
  }
  return {
    config: touch({ ...config, apps: [...config.apps, app] }),
    app,
  }
}

export function updateApp(config: Config, appId: string, patch: Partial<AppEntry>): Config {
  return touch({
    ...config,
    apps: config.apps.map((app) => (app.id === appId ? { ...app, ...patch, id: app.id } : app)),
  })
}

export function removeApp(config: Config, appId: string): Config {
  return touch({ ...config, apps: config.apps.filter((app) => app.id !== appId) })
}

export function togglePinned(config: Config, appId: string): Config {
  const app = findApp(config, appId)
  if (!app) return config
  return updateApp(config, appId, { pinned: !app.pinned })
}

/**
 * Moves an app to a category and to a position inside that category.
 * `targetIndex` is an index among the category's apps after the app is removed.
 */
export function reorderApp(config: Config, appId: string, targetCategoryId: string, targetIndex: number): Config {
  const app = findApp(config, appId)
  if (!app || !findCategory(config, targetCategoryId)) return config
  const remaining = config.apps.filter((entry) => entry.id !== appId)
  const targetApps = remaining.filter((entry) => entry.categoryId === targetCategoryId)
  const index = Math.max(0, Math.min(Math.round(targetIndex), targetApps.length))
  const moved: AppEntry = { ...app, categoryId: targetCategoryId }

  let insertAt = remaining.length
  if (targetApps.length > 0 && index < targetApps.length) {
    insertAt = remaining.findIndex((entry) => entry.id === targetApps[index]!.id)
  } else if (targetApps.length > 0) {
    insertAt = remaining.findIndex((entry) => entry.id === targetApps[targetApps.length - 1]!.id) + 1
  }

  const apps = [...remaining.slice(0, insertAt), moved, ...remaining.slice(insertAt)]
  return touch({ ...config, apps })
}

export function moveAppWithinCategory(config: Config, appId: string, direction: -1 | 1): Config {
  const app = findApp(config, appId)
  if (!app) return config
  const categoryApps = appsInCategory(config, app.categoryId)
  const index = categoryApps.findIndex((entry) => entry.id === appId)
  const target = index + direction
  if (index < 0 || target < 0 || target >= categoryApps.length) return config
  return reorderApp(config, appId, app.categoryId, target)
}

export function reorderAppBefore(
  config: Config,
  draggedId: string,
  targetId: string,
  position: 'before' | 'after',
): Config {
  if (draggedId === targetId) return config
  const dragged = findApp(config, draggedId)
  const target = findApp(config, targetId)
  if (!dragged || !target) return config
  const targetApps = appsInCategory(config, target.categoryId).filter((app) => app.id !== draggedId)
  const targetIndex = targetApps.findIndex((app) => app.id === targetId)
  if (targetIndex < 0) return config
  return reorderApp(config, draggedId, target.categoryId, position === 'after' ? targetIndex + 1 : targetIndex)
}

export function updateSettings(config: Config, settings: Settings): Config {
  return touch({ ...config, settings })
}

export function countPinned(config: Config): number {
  return config.apps.filter((app) => app.pinned).length
}
