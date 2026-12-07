import {
  CONFIG_VERSION,
  type AppEntry,
  type Category,
  type Config,
  type Settings,
} from './types'

export const DEFAULT_SETTINGS: Settings = {
  appearance: {
    theme: 'verdant',
    tileSize: 'cozy',
    density: 'comfortable',
    radius: 16,
    surfaceOpacity: 0.86,
    fontScale: 1,
    animations: true,
    background: 'aurora',
  },
  layout: {
    columns: 'auto',
    contentWidth: 'wide',
    showCategoryTitles: true,
    showDescriptions: true,
    showFavorites: true,
    showHeaderClock: true,
    showHeaderSearch: true,
    showFooter: true,
  },
  behavior: {
    openInNewTab: true,
    autoFocusSearch: false,
    hotkeys: true,
    searchDescriptions: true,
    searchCategories: true,
    confirmDelete: true,
    showHints: true,
  },
  status: {
    enabled: true,
    intervalSec: 60,
    timeoutMs: 4000,
  },
}

export function cloneSettings(settings: Settings = DEFAULT_SETTINGS): Settings {
  return {
    appearance: { ...settings.appearance },
    layout: { ...settings.layout },
    behavior: { ...settings.behavior },
    status: { ...settings.status },
  }
}

export function createEmptyConfig(): Config {
  return {
    version: CONFIG_VERSION,
    revision: 0,
    updatedAt: new Date().toISOString(),
    categories: [],
    apps: [],
    settings: cloneSettings(),
  }
}

/**
 * First-run catalogue. It contains only services that actually exist in the
 * Orpheus ecosystem; everything else is added by the user through the UI.
 *
 * URLs are root-relative on purpose: the gateway serves Orpheus Home and the
 * services from one origin, so the catalogue stays portable across hosts and
 * sub-paths. Absolute URLs are fully supported too.
 */
export function createSeedConfig(): Config {
  const categories: Category[] = [
    { id: 'cat-music', name: 'Музыка', icon: 'AudioWaveform', accent: '#66FF99' },
    { id: 'cat-photos', name: 'Фото', icon: 'Images', accent: '#C4A0FF' },
    { id: 'cat-files', name: 'Файлы', icon: 'Folder', accent: '#58D6FF' },
    { id: 'cat-network', name: 'Сеть', icon: 'Network', accent: '#88DDFF' },
  ]

  const app = (entry: Omit<AppEntry, 'newTab' | 'size' | 'checkStatus' | 'healthUrl'> & Partial<Pick<AppEntry, 'newTab' | 'size' | 'checkStatus' | 'healthUrl'>>): AppEntry => ({
    newTab: 'inherit',
    size: 'standard',
    checkStatus: true,
    healthUrl: '',
    ...entry,
  })

  const apps: AppEntry[] = [
    app({
      id: 'app-navidrome',
      name: 'Navidrome',
      description: 'Стриминг музыкальной библиотеки',
      url: '/music/navidrome/',
      categoryId: 'cat-music',
      icon: { kind: 'lucide', name: 'Disc3' },
      accent: '#66FF99',
      pinned: true,
    }),
    app({
      id: 'app-tagr',
      name: 'Tagr',
      description: 'Теги и обложки альбомов',
      url: '/music/tags',
      categoryId: 'cat-music',
      icon: { kind: 'lucide', name: 'Tags' },
      accent: '#C4A0FF',
      pinned: false,
    }),
    app({
      id: 'app-copyparty',
      name: 'Copyparty',
      description: 'Загрузка музыки в Inbox',
      url: '/music/uploads/',
      categoryId: 'cat-music',
      icon: { kind: 'lucide', name: 'CloudUpload' },
      accent: '#88DDFF',
      pinned: false,
    }),
    app({
      id: 'app-immich',
      name: 'Immich',
      description: 'Фото и видео',
      url: '/',
      categoryId: 'cat-photos',
      icon: { kind: 'lucide', name: 'Images' },
      accent: '#C4A0FF',
      pinned: true,
      size: 'wide',
    }),
    app({
      id: 'app-nextcloud',
      name: 'Nextcloud',
      description: 'Файлы и синхронизация',
      url: '/nextcloud/',
      categoryId: 'cat-files',
      icon: { kind: 'lucide', name: 'Cloud' },
      accent: '#58D6FF',
      pinned: true,
    }),
    app({
      id: 'app-tailscale',
      name: 'Tailscale',
      description: 'Управление tailnet',
      url: 'https://login.tailscale.com/admin/machines',
      categoryId: 'cat-network',
      icon: { kind: 'lucide', name: 'Network' },
      accent: '#88DDFF',
      pinned: false,
      checkStatus: false,
    }),
  ]

  return {
    version: CONFIG_VERSION,
    revision: 1,
    updatedAt: new Date().toISOString(),
    categories,
    apps,
    settings: cloneSettings(),
  }
}
