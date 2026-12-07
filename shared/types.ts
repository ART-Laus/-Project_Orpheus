/**
 * Orpheus Home — shared domain model.
 *
 * This file is imported by both the browser bundle and the Node server.
 * Keep it free of Node-only and DOM-only APIs.
 */

export const CONFIG_VERSION = 1 as const

export const ICON_NAMES = [
  'Activity',
  'Airplay',
  'DiscAlbum',
  'Aperture',
  'Archive',
  'AudioLines',
  'Bell',
  'BookOpen',
  'Bookmark',
  'Box',
  'Boxes',
  'Bug',
  'Cable',
  'Calendar',
  'Camera',
  'Cloud',
  'CloudCog',
  'CloudUpload',
  'CodeXml',
  'Coffee',
  'Compass',
  'Container',
  'Cpu',
  'Database',
  'Disc3',
  'Download',
  'Eye',
  'FileText',
  'Film',
  'FingerprintPattern',
  'FlaskConical',
  'Folder',
  'FolderUp',
  'Gamepad2',
  'Gauge',
  'GitBranch',
  'Globe',
  'HardDrive',
  'Headphones',
  'Heart',
  'House',
  'Image',
  'Images',
  'KeyRound',
  'LayoutGrid',
  'Library',
  'Link',
  'ListMusic',
  'Lock',
  'Mail',
  'Map',
  'MessageSquare',
  'Mic',
  'Monitor',
  'AudioWaveform',
  'Network',
  'Package',
  'PanelLeft',
  'Play',
  'Puzzle',
  'Radio',
  'Rocket',
  'Router',
  'Server',
  'ServerCog',
  'Settings',
  'Shield',
  'Signal',
  'SlidersHorizontal',
  'Sparkles',
  'Star',
  'Tags',
  'Terminal',
  'Tv',
  'Upload',
  'User',
  'Users',
  'Video',
  'Volume2',
  'WavesLadder',
  'Webhook',
  'Wifi',
  'Workflow',
  'Wrench',
  'Zap',
] as const

export type IconName = (typeof ICON_NAMES)[number]

export type ThemeId = 'verdant' | 'amethyst'
export type BackgroundStyle = 'aurora' | 'grid' | 'plain'
export type GlobalTileSize = 'compact' | 'cozy' | 'roomy'
export type TileSize = 'compact' | 'standard' | 'wide'
export type Density = 'compact' | 'comfortable' | 'spacious'
export type ContentWidth = 'narrow' | 'wide' | 'full'
export type GridColumns = 'auto' | 2 | 3 | 4 | 5 | 6
export type NewTabMode = 'inherit' | 'new' | 'same'

export type IconRef =
  | { kind: 'lucide'; name: IconName }
  | { kind: 'image'; src: string }
  | { kind: 'letter'; text: string }

export interface AppEntry {
  id: string
  name: string
  description: string
  url: string
  categoryId: string
  icon: IconRef
  accent: string | null
  size: TileSize
  newTab: NewTabMode
  pinned: boolean
  checkStatus: boolean
  healthUrl: string
}

export interface Category {
  id: string
  name: string
  icon: IconName | null
  accent: string | null
}

export interface Settings {
  appearance: {
    theme: ThemeId
    tileSize: GlobalTileSize
    density: Density
    radius: number
    surfaceOpacity: number
    fontScale: number
    animations: boolean
    background: BackgroundStyle
  }
  layout: {
    columns: GridColumns
    contentWidth: ContentWidth
    showCategoryTitles: boolean
    showDescriptions: boolean
    showFavorites: boolean
    showHeaderClock: boolean
    showHeaderSearch: boolean
    showFooter: boolean
  }
  behavior: {
    openInNewTab: boolean
    autoFocusSearch: boolean
    hotkeys: boolean
    searchDescriptions: boolean
    searchCategories: boolean
    confirmDelete: boolean
    showHints: boolean
  }
  status: {
    enabled: boolean
    intervalSec: number
    timeoutMs: number
  }
}

export interface Config {
  version: typeof CONFIG_VERSION
  revision: number
  updatedAt: string
  categories: Category[]
  apps: AppEntry[]
  settings: Settings
}

export type HealthState = 'online' | 'offline' | 'unknown'

export interface AppStatus {
  state: HealthState
  checkedAt: string | null
  latencyMs: number | null
  detail?: string
}

export interface StatusResponse {
  enabled: boolean
  intervalSec: number
  checkedAt: string | null
  apps: Record<string, AppStatus>
}

export interface BackupInfo {
  name: string
  size: number
  createdAt: string
}

export interface AuthStatus {
  configured: boolean
  authenticated: boolean
}

export interface ApiErrorBody {
  error: string
  details?: string[]
  code?: string
  currentRevision?: number
}

export interface ConfigEnvelope {
  config: Config
}
