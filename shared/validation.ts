import { DEFAULT_SETTINGS, cloneSettings } from './defaults'
import {
  CONFIG_VERSION,
  ICON_NAMES,
  type AppEntry,
  type Category,
  type Config,
  type ContentWidth,
  type Density,
  type GlobalTileSize,
  type GridColumns,
  type IconName,
  type IconRef,
  type NewTabMode,
  type Settings,
  type ThemeId,
  type TileSize,
} from './types'

export const LIMITS = {
  maxApps: 300,
  maxCategories: 40,
  maxName: 60,
  maxCategoryName: 48,
  maxDescription: 180,
  maxUrl: 2048,
  maxIconBytes: 120 * 1024,
} as const

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/
const HEX_RE = /^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/
const CONTROL_RE = /[\u0000-\u001f\u007f]/
const IMAGE_DATA_RE = /^data:image\/(png|jpeg|webp|gif|svg\+xml|x-icon|vnd\.microsoft\.icon);base64,([A-Za-z0-9+/=\s]+)$/i

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; errors: string[] }

type UnknownRecord = Record<string, unknown>

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function cleanText(value: unknown, max: number, label: string, errors: string[], required = false): string {
  if (typeof value !== 'string') {
    if (required) errors.push(`${label}: ожидается строка`)
    return ''
  }
  const text = value.replace(CONTROL_RE, '').replace(/\s+/g, ' ').trim()
  if (required && text.length === 0) errors.push(`${label}: не может быть пустым`)
  if (text.length > max) errors.push(`${label}: не длиннее ${max} символов`)
  return text.slice(0, max)
}

function readBoolean(value: unknown, fallback: boolean, label: string, errors: string[]): boolean {
  if (value === undefined) return fallback
  if (typeof value !== 'boolean') {
    errors.push(`${label}: ожидается true или false`)
    return fallback
  }
  return value
}

function readNumber(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
  label: string,
  errors: string[],
  integer = false,
): number {
  if (value === undefined) return fallback
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    errors.push(`${label}: ожидается число`)
    return fallback
  }
  const number = integer ? Math.round(value) : value
  if (number < min || number > max) {
    errors.push(`${label}: допустимо от ${min} до ${max}`)
    return fallback
  }
  return number
}

function readEnum<T extends string>(value: unknown, allowed: readonly T[], fallback: T, label: string, errors: string[]): T {
  if (value === undefined) return fallback
  if (typeof value !== 'string' || !allowed.includes(value as T)) {
    errors.push(`${label}: недопустимое значение`)
    return fallback
  }
  return value as T
}

export function normalizeHex(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null
  if (typeof value !== 'string') return null
  const match = HEX_RE.exec(value.trim())
  if (!match) return null
  let hex = match[1]!.toUpperCase()
  if (hex.length === 3) hex = hex.split('').map((char) => char + char).join('')
  return `#${hex}`
}

function readAccent(value: unknown, label: string, errors: string[]): string | null {
  if (value === undefined || value === null || value === '') return null
  const normalized = normalizeHex(value)
  if (!normalized) {
    errors.push(`${label}: ожидается цвет в формате #RRGGBB`)
    return null
  }
  return normalized
}

export function isValidIconName(value: unknown): value is IconName {
  return typeof value === 'string' && (ICON_NAMES as readonly string[]).includes(value)
}

function readIcon(value: unknown, appName: string, errors: string[]): IconRef {
  if (!isRecord(value)) {
    return { kind: 'letter', text: (appName || '?').slice(0, 2).toUpperCase() }
  }
  if (value.kind === 'lucide') {
    if (!isValidIconName(value.name)) {
      errors.push('Иконка: неизвестный символ')
      return { kind: 'letter', text: appName.slice(0, 2).toUpperCase() }
    }
    return { kind: 'lucide', name: value.name }
  }
  if (value.kind === 'image') {
    const src = typeof value.src === 'string' ? value.src.trim() : ''
    if (!src) {
      errors.push('Иконка: пустое изображение')
      return { kind: 'letter', text: appName.slice(0, 2).toUpperCase() }
    }
    const dataMatch = IMAGE_DATA_RE.exec(src)
    if (dataMatch) {
      const payload = dataMatch[2]!.replace(/\s/g, '')
      const bytes = Math.floor((payload.length * 3) / 4)
      if (bytes > LIMITS.maxIconBytes) {
        errors.push(`Иконка: изображение больше ${Math.round(LIMITS.maxIconBytes / 1024)} КБ`)
      }
      if (dataMatch[1]!.toLowerCase() === 'svg+xml') {
        let svg = ''
        try {
          const binary = atob(payload)
          const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0))
          svg = new TextDecoder().decode(bytes).toLowerCase()
        } catch {
          errors.push('Иконка: повреждённый SVG')
        }
        const forbidden = ['<script', 'onload=', 'onerror=', 'onclick=', 'javascript:', '<foreignobject', '<!entity', '<iframe']
        if (forbidden.some((needle) => svg.includes(needle))) {
          errors.push('Иконка: SVG содержит небезопасные элементы')
        }
      }
      return { kind: 'image', src }
    }
    if (/^https?:\/\//i.test(src)) {
      const error = validateLinkUrl(src, { required: true, allowRelative: false })
      if (error) errors.push(`Иконка: ${error}`)
      return { kind: 'image', src }
    }
    errors.push('Иконка: укажите data:image/... или http(s)-ссылку')
    return { kind: 'letter', text: appName.slice(0, 2).toUpperCase() }
  }
  if (value.kind === 'letter') {
    const text = typeof value.text === 'string' ? Array.from(value.text.trim()).slice(0, 2).join('') : ''
    if (!text) {
      errors.push('Иконка: укажите 1–2 символа')
      return { kind: 'letter', text: appName.slice(0, 2).toUpperCase() || '?' }
    }
    return { kind: 'letter', text: text.toUpperCase() }
  }
  errors.push('Иконка: неизвестный тип')
  return { kind: 'letter', text: appName.slice(0, 2).toUpperCase() || '?' }
}

/**
 * Accepts absolute http(s) links and root-relative paths (for services behind
 * the same reverse proxy). Rejects credentials, control characters, protocol
 * relative URLs and every non-web protocol.
 */
export function validateLinkUrl(
  raw: string,
  options: { required?: boolean; allowRelative?: boolean } = {},
): string | null {
  const { required = false, allowRelative = true } = options
  const value = raw.trim()
  if (!value) return required ? 'укажите URL' : null
  if (value.length > LIMITS.maxUrl) return `URL длиннее ${LIMITS.maxUrl} символов`
  if (CONTROL_RE.test(value)) return 'URL содержит недопустимые символы'
  if (/\s/.test(value)) return 'URL не должен содержать пробелы'
  if (value.startsWith('//') || value.startsWith('/\\')) return 'протокол-относительные URL запрещены'
  if (value.startsWith('/')) {
    if (!allowRelative) return 'нужен абсолютный http(s)-URL'
    return null
  }
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    return 'некорректный URL'
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return 'разрешены только http и https'
  }
  if (!parsed.hostname) return 'URL без хоста'
  if (parsed.username || parsed.password) return 'URL не должен содержать логин или пароль'
  return null
}

function readTileSize(value: unknown, errors: string[], label: string): TileSize {
  return readEnum<TileSize>(value, ['compact', 'standard', 'wide'], 'standard', label, errors)
}

function readNewTab(value: unknown, errors: string[]): NewTabMode {
  return readEnum<NewTabMode>(value, ['inherit', 'new', 'same'], 'inherit', 'Открытие ссылки', errors)
}

function parseCategory(value: unknown, index: number, errors: string[], seen: Set<string>): Category | null {
  if (!isRecord(value)) {
    errors.push(`Категория #${index + 1}: ожидается объект`)
    return null
  }
  const id = typeof value.id === 'string' ? value.id.trim() : ''
  if (!ID_RE.test(id)) {
    errors.push(`Категория #${index + 1}: некорректный id`)
    return null
  }
  if (seen.has(id)) {
    errors.push(`Категория #${index + 1}: повторяющийся id`)
    return null
  }
  seen.add(id)
  const name = cleanText(value.name, LIMITS.maxCategoryName, `Категория #${index + 1}`, errors, true)
  let icon: IconName | null = null
  if (value.icon !== null && value.icon !== undefined && value.icon !== '') {
    if (isValidIconName(value.icon)) icon = value.icon
    else errors.push(`Категория «${name || index + 1}»: неизвестная иконка`)
  }
  const accent = readAccent(value.accent, `Категория «${name || index + 1}»`, errors)
  return { id, name, icon, accent }
}

function parseApp(value: unknown, index: number, categoryIds: Set<string>, errors: string[], seen: Set<string>): AppEntry | null {
  if (!isRecord(value)) {
    errors.push(`Приложение #${index + 1}: ожидается объект`)
    return null
  }
  const id = typeof value.id === 'string' ? value.id.trim() : ''
  if (!ID_RE.test(id)) {
    errors.push(`Приложение #${index + 1}: некорректный id`)
    return null
  }
  if (seen.has(id)) {
    errors.push(`Приложение #${index + 1}: повторяющийся id`)
    return null
  }
  seen.add(id)

  const name = cleanText(value.name, LIMITS.maxName, `Приложение #${index + 1}`, errors, true)
  const description = cleanText(value.description, LIMITS.maxDescription, `Приложение «${name || index + 1}»`, errors)
  const url = typeof value.url === 'string' ? value.url.trim() : ''
  const urlError = validateLinkUrl(url, { required: true, allowRelative: true })
  if (urlError) errors.push(`Приложение «${name || index + 1}»: ${urlError}`)

  const categoryId = typeof value.categoryId === 'string' ? value.categoryId.trim() : ''
  if (!categoryIds.has(categoryId)) {
    errors.push(`Приложение «${name || index + 1}»: категория не найдена`)
  }

  const healthUrl = typeof value.healthUrl === 'string' ? value.healthUrl.trim() : ''
  if (healthUrl) {
    const healthError = validateLinkUrl(healthUrl, { required: false, allowRelative: true })
    if (healthError) errors.push(`Приложение «${name || index + 1}»: health URL — ${healthError}`)
  }

  return {
    id,
    name,
    description,
    url,
    categoryId,
    icon: readIcon(value.icon, name, errors),
    accent: readAccent(value.accent, `Приложение «${name || index + 1}»`, errors),
    size: readTileSize(value.size, errors, `Приложение «${name || index + 1}»: размер`),
    newTab: readNewTab(value.newTab, errors),
    pinned: readBoolean(value.pinned, false, `Приложение «${name || index + 1}»: избранное`, errors),
    checkStatus: readBoolean(value.checkStatus, false, `Приложение «${name || index + 1}»: мониторинг`, errors),
    healthUrl,
  }
}

export function parseSettings(value: unknown): ValidationResult<Settings> {
  const errors: string[] = []
  const settings = cloneSettings()
  if (!isRecord(value)) {
    if (value !== undefined) errors.push('Настройки: ожидается объект')
    return { ok: true, value: settings }
  }

  const appearance = isRecord(value.appearance) ? value.appearance : {}
  const layout = isRecord(value.layout) ? value.layout : {}
  const behavior = isRecord(value.behavior) ? value.behavior : {}
  const status = isRecord(value.status) ? value.status : {}

  settings.appearance.theme = readEnum<ThemeId>(
    appearance.theme,
    ['verdant', 'amethyst'],
    settings.appearance.theme,
    'Тема',
    errors,
  )
  settings.appearance.tileSize = readEnum<GlobalTileSize>(
    appearance.tileSize,
    ['compact', 'cozy', 'roomy'],
    settings.appearance.tileSize,
    'Размер плиток',
    errors,
  )
  settings.appearance.density = readEnum<Density>(
    appearance.density,
    ['compact', 'comfortable', 'spacious'],
    settings.appearance.density,
    'Плотность',
    errors,
  )
  settings.appearance.background = readEnum(
    appearance.background,
    ['aurora', 'grid', 'plain'] as const,
    settings.appearance.background,
    'Фон',
    errors,
  )
  settings.appearance.radius = readNumber(appearance.radius, settings.appearance.radius, 4, 28, 'Скругление', errors, true)
  settings.appearance.surfaceOpacity = readNumber(
    appearance.surfaceOpacity,
    settings.appearance.surfaceOpacity,
    0.5,
    1,
    'Прозрачность',
    errors,
  )
  settings.appearance.fontScale = readNumber(appearance.fontScale, settings.appearance.fontScale, 0.85, 1.2, 'Масштаб шрифта', errors)
  settings.appearance.animations = readBoolean(
    appearance.animations,
    settings.appearance.animations,
    'Анимации',
    errors,
  )

  const columns = layout.columns
  if (columns === undefined) {
    settings.layout.columns = DEFAULT_SETTINGS.layout.columns
  } else if (columns === 'auto') {
    settings.layout.columns = 'auto'
  } else if (typeof columns === 'number' && [2, 3, 4, 5, 6].includes(columns)) {
    settings.layout.columns = columns as GridColumns
  } else {
    errors.push('Колонки: допустимо auto или 2–6')
  }
  settings.layout.contentWidth = readEnum<ContentWidth>(
    layout.contentWidth,
    ['narrow', 'wide', 'full'],
    settings.layout.contentWidth,
    'Ширина контента',
    errors,
  )
  settings.layout.showCategoryTitles = readBoolean(
    layout.showCategoryTitles,
    settings.layout.showCategoryTitles,
    'Заголовки категорий',
    errors,
  )
  settings.layout.showDescriptions = readBoolean(
    layout.showDescriptions,
    settings.layout.showDescriptions,
    'Описания',
    errors,
  )
  settings.layout.showFavorites = readBoolean(
    layout.showFavorites,
    settings.layout.showFavorites,
    'Избранное',
    errors,
  )
  settings.layout.showHeaderClock = readBoolean(
    layout.showHeaderClock,
    settings.layout.showHeaderClock,
    'Часы',
    errors,
  )
  settings.layout.showHeaderSearch = readBoolean(
    layout.showHeaderSearch,
    settings.layout.showHeaderSearch,
    'Поиск в шапке',
    errors,
  )
  settings.layout.showFooter = readBoolean(layout.showFooter, settings.layout.showFooter, 'Подвал', errors)

  settings.behavior.openInNewTab = readBoolean(
    behavior.openInNewTab,
    settings.behavior.openInNewTab,
    'Открывать в новой вкладке',
    errors,
  )
  settings.behavior.autoFocusSearch = readBoolean(
    behavior.autoFocusSearch,
    settings.behavior.autoFocusSearch,
    'Автофокус поиска',
    errors,
  )
  settings.behavior.hotkeys = readBoolean(behavior.hotkeys, settings.behavior.hotkeys, 'Горячие клавиши', errors)
  settings.behavior.searchDescriptions = readBoolean(
    behavior.searchDescriptions,
    settings.behavior.searchDescriptions,
    'Поиск по описаниям',
    errors,
  )
  settings.behavior.searchCategories = readBoolean(
    behavior.searchCategories,
    settings.behavior.searchCategories,
    'Поиск по категориям',
    errors,
  )
  settings.behavior.confirmDelete = readBoolean(
    behavior.confirmDelete,
    settings.behavior.confirmDelete,
    'Подтверждение удаления',
    errors,
  )
  settings.behavior.showHints = readBoolean(behavior.showHints, settings.behavior.showHints, 'Подсказки', errors)

  settings.status.enabled = readBoolean(status.enabled, settings.status.enabled, 'Мониторинг', errors)
  settings.status.intervalSec = readNumber(
    status.intervalSec,
    settings.status.intervalSec,
    30,
    600,
    'Интервал проверки',
    errors,
    true,
  )
  settings.status.timeoutMs = readNumber(
    status.timeoutMs,
    settings.status.timeoutMs,
    1000,
    10000,
    'Таймаут проверки',
    errors,
    true,
  )

  return errors.length > 0 ? { ok: false, errors } : { ok: true, value: settings }
}

export function parseConfig(input: unknown): ValidationResult<Config> {
  const errors: string[] = []
  if (!isRecord(input)) return { ok: false, errors: ['Конфигурация должна быть объектом JSON'] }

  if (input.version !== undefined && input.version !== CONFIG_VERSION) {
    errors.push(`Неподдерживаемая версия конфигурации: ${String(input.version)}`)
  }

  const rawCategories = Array.isArray(input.categories) ? input.categories : null
  if (!rawCategories) errors.push('Поле categories должно быть массивом')
  if (rawCategories && rawCategories.length > LIMITS.maxCategories) {
    errors.push(`Слишком много категорий: максимум ${LIMITS.maxCategories}`)
  }

  const categories: Category[] = []
  const categoryIds = new Set<string>()
  for (const [index, entry] of (rawCategories ?? []).slice(0, LIMITS.maxCategories).entries()) {
    const category = parseCategory(entry, index, errors, categoryIds)
    if (category) categories.push(category)
  }
  const names = new Set<string>()
  for (const category of categories) {
    const key = category.name.toLocaleLowerCase('ru')
    if (names.has(key)) errors.push(`Категория «${category.name}» повторяется`)
    names.add(key)
  }

  const rawApps = Array.isArray(input.apps) ? input.apps : null
  if (!rawApps) errors.push('Поле apps должно быть массивом')
  if (rawApps && rawApps.length > LIMITS.maxApps) {
    errors.push(`Слишком много приложений: максимум ${LIMITS.maxApps}`)
  }
  if (rawApps && rawApps.length > 0 && categories.length === 0) {
    errors.push('Добавьте хотя бы одну категорию')
  }

  const apps: AppEntry[] = []
  const appIds = new Set<string>()
  for (const [index, entry] of (rawApps ?? []).slice(0, LIMITS.maxApps).entries()) {
    const app = parseApp(entry, index, categoryIds, errors, appIds)
    if (app) apps.push(app)
  }

  const settingsResult = parseSettings(input.settings)
  if (!settingsResult.ok) errors.push(...settingsResult.errors)

  let revision = 0
  if (input.revision !== undefined) {
    if (typeof input.revision !== 'number' || !Number.isInteger(input.revision) || input.revision < 0) {
      errors.push('revision: ожидается неотрицательное целое число')
    } else {
      revision = input.revision
    }
  }

  let updatedAt = new Date().toISOString()
  if (input.updatedAt !== undefined) {
    if (typeof input.updatedAt !== 'string' || Number.isNaN(Date.parse(input.updatedAt))) {
      errors.push('updatedAt: ожидается ISO-дата')
    } else {
      updatedAt = new Date(input.updatedAt).toISOString()
    }
  }

  if (errors.length > 0) return { ok: false, errors: [...new Set(errors)] }
  if (!settingsResult.ok) return { ok: false, errors: settingsResult.errors }

  return {
    ok: true,
    value: {
      version: CONFIG_VERSION,
      revision,
      updatedAt,
      categories,
      apps,
      settings: settingsResult.value,
    },
  }
}
