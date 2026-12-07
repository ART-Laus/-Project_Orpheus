import { useState, type CSSProperties, type DragEvent } from 'react'
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  FolderPlus,
  LayoutGrid,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react'
import type { AppEntry, AppStatus, Category, Settings } from '../../../shared/types'
import { cn } from '../../lib/format'
import { AppCard } from './AppCard'
import { LucideGlyph } from '../icons/IconRenderer'
import { IconButton } from '../ui/Button'

interface CategorySectionProps {
  category: Category
  apps: AppEntry[]
  settings: Settings
  statuses: Record<string, AppStatus> | null
  index: number
  total: number
  collapsed: boolean
  editMode: boolean
  onToggleCollapse: (categoryId: string) => void
  onAddApp: (category: Category) => void
  onEditCategory: (category: Category) => void
  onDeleteCategory: (category: Category) => void
  onMoveCategory: (category: Category, direction: -1 | 1) => void
  onDropApp: (appId: string, categoryId: string) => void
  onEditApp: (app: AppEntry) => void
  onDeleteApp: (app: AppEntry) => void
  onTogglePinApp: (app: AppEntry) => void
  onMoveApp: (app: AppEntry, direction: -1 | 1) => void
}

export function CategorySection({
  category,
  apps,
  settings,
  statuses,
  index,
  total,
  collapsed,
  editMode,
  onToggleCollapse,
  onAddApp,
  onEditCategory,
  onDeleteCategory,
  onMoveCategory,
  onDropApp,
  onEditApp,
  onDeleteApp,
  onTogglePinApp,
  onMoveApp,
}: CategorySectionProps) {
  const [dragOver, setDragOver] = useState(false)
  const accent = category.accent ?? 'var(--accent)'

  const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!editMode) return
    if (!event.dataTransfer.types.includes('text/x-orpheus-app')) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
    setDragOver(true)
  }

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    if (!editMode) return
    event.preventDefault()
    setDragOver(false)
    const appId = event.dataTransfer.getData('text/x-orpheus-app')
    if (appId) onDropApp(appId, category.id)
  }

  return (
    <section
      className={cn('category', collapsed && 'is-collapsed', dragOver && 'is-drop-target')}
      style={{ '--category-accent': accent } as CSSProperties}
      data-category-id={category.id}
      onDragOver={handleDragOver}
      onDragLeave={(event) => {
        if (event.currentTarget.contains(event.relatedTarget as Node)) return
        setDragOver(false)
      }}
      onDrop={handleDrop}
    >
      <div className="category-head">
        <button
          type="button"
          className="category-collapse"
          onClick={() => onToggleCollapse(category.id)}
          aria-expanded={!collapsed}
          title={collapsed ? 'Развернуть' : 'Свернуть'}
        >
          <ChevronDown size={16} className="category-chevron" aria-hidden="true" />
        </button>
        <span className="category-icon">
          {category.icon ? (
            <LucideGlyph name={category.icon} size={17} strokeWidth={1.8} />
          ) : (
            <LayoutGrid size={17} strokeWidth={1.8} aria-hidden="true" />
          )}
        </span>
        <button
          type="button"
          className="category-title"
          onClick={() => onToggleCollapse(category.id)}
          aria-expanded={!collapsed}
        >
          {category.name}
        </button>
        <span className="category-count">{apps.length}</span>
        <span className="category-rule" aria-hidden="true" />
        {editMode ? (
          <div className="category-actions">
            <IconButton size="sm" label="Добавить приложение" onClick={() => onAddApp(category)}>
              <Plus size={15} aria-hidden="true" />
            </IconButton>
            <IconButton
              size="sm"
              label="Переместить категорию выше"
              onClick={() => onMoveCategory(category, -1)}
              disabled={index === 0}
            >
              <ArrowUp size={14} aria-hidden="true" />
            </IconButton>
            <IconButton
              size="sm"
              label="Переместить категорию ниже"
              onClick={() => onMoveCategory(category, 1)}
              disabled={index === total - 1}
            >
              <ArrowDown size={14} aria-hidden="true" />
            </IconButton>
            <IconButton size="sm" label="Переименовать категорию" onClick={() => onEditCategory(category)}>
              <Pencil size={14} aria-hidden="true" />
            </IconButton>
            <IconButton
              size="sm"
              label="Удалить категорию"
              tone="danger"
              onClick={() => onDeleteCategory(category)}
            >
              <Trash2 size={14} aria-hidden="true" />
            </IconButton>
          </div>
        ) : null}
      </div>

      {!collapsed ? (
        apps.length > 0 ? (
          <div className="apps-grid">
            {apps.map((app) => (
              <AppCard
                key={app.id}
                app={app}
                category={category}
                settings={settings}
                status={statuses?.[app.id]}
                editMode={editMode}
                onEdit={onEditApp}
                onDelete={onDeleteApp}
                onTogglePin={onTogglePinApp}
                onMove={onMoveApp}
              />
            ))}
            {editMode ? (
              <button type="button" className="app-add-tile" onClick={() => onAddApp(category)}>
                <Plus size={20} aria-hidden="true" />
                <span>Добавить сервис</span>
              </button>
            ) : null}
          </div>
        ) : (
          <div className={cn('category-empty', editMode && 'is-editing')}>
            <FolderPlus size={18} aria-hidden="true" />
            <span>
              {editMode
                ? 'В категории пока нет сервисов — добавьте первый или перетащите плитку сюда.'
                : 'В этой категории пока нет сервисов.'}
            </span>
            {editMode ? (
              <button type="button" className="text-button" onClick={() => onAddApp(category)}>
                Добавить
              </button>
            ) : null}
          </div>
        )
      ) : null}
    </section>
  )
}
