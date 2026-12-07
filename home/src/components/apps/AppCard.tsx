import type { CSSProperties, DragEvent } from 'react'
import { ArrowLeft, ArrowRight, ArrowUpRight, Pencil, Pin, PinOff, Trash2 } from 'lucide-react'
import type { AppEntry, AppStatus, Category, Settings } from '../../../shared/types'
import { cn, safeHostname } from '../../lib/format'
import { AppGlyph } from '../icons/IconRenderer'
import { IconButton } from '../ui/Button'
import { StatusDot } from '../ui/StatusDot'

interface AppCardProps {
  app: AppEntry
  category: Category
  settings: Settings
  status?: AppStatus
  editMode: boolean
  onEdit: (app: AppEntry) => void
  onDelete: (app: AppEntry) => void
  onTogglePin: (app: AppEntry) => void
  onMove: (app: AppEntry, direction: -1 | 1) => void
}

export function AppCard({
  app,
  category,
  settings,
  status,
  editMode,
  onEdit,
  onDelete,
  onTogglePin,
  onMove,
}: AppCardProps) {
  const openInNewTab =
    app.newTab === 'new' || (app.newTab === 'inherit' && settings.behavior.openInNewTab)
  const accent = app.accent ?? category.accent ?? 'var(--accent)'
  const showDescription = settings.layout.showDescriptions && app.description.length > 0
  const statusEnabled = settings.status.enabled && app.checkStatus

  const style = {
    '--tile-accent': accent,
  } as CSSProperties

  const inner = (
    <>
      <div className="app-card-top">
        <span className="app-icon">
          <AppGlyph icon={app.icon} name={app.name} size={24} className="app-icon-glyph" />
        </span>
        <span className="app-card-badges">
          {statusEnabled ? <StatusDot status={status} enabled /> : null}
          {app.pinned ? (
            <span className="pin-mark" title="В избранном">
              <Pin size={12} aria-hidden="true" />
            </span>
          ) : null}
        </span>
      </div>
      <div className="app-card-copy">
        <h3 className="app-name">{app.name}</h3>
        {showDescription ? <p className="app-description">{app.description}</p> : null}
      </div>
      <div className="app-card-foot">
        <span className="app-host">{safeHostname(app.url)}</span>
        <ArrowUpRight size={14} className="app-open-icon" aria-hidden="true" />
      </div>
    </>
  )

  const dragProps = editMode
    ? {
        draggable: true,
        onDragStart: (event: DragEvent<HTMLDivElement>) => {
          event.dataTransfer.setData('text/x-orpheus-app', app.id)
          event.dataTransfer.effectAllowed = 'move'
        },
      }
    : {}

  return (
    <div
      className={cn(
        'app-card',
        `app-size-${app.size}`,
        editMode && 'is-editing',
      )}
      style={style}
      data-app-id={app.id}
      {...dragProps}
    >
      {editMode ? (
        <div className="app-card-link app-card-static">{inner}</div>
      ) : (
        <a
          className="app-card-link"
          href={app.url}
          target={openInNewTab ? '_blank' : undefined}
          rel={openInNewTab ? 'noopener noreferrer' : undefined}
          aria-label={`${app.name}${app.description ? ` — ${app.description}` : ''}`}
        >
          {inner}
        </a>
      )}

      {editMode ? (
        <div className="app-edit-bar">
          <IconButton
            size="sm"
            label="Переместить выше"
            onClick={() => onMove(app, -1)}
          >
            <ArrowLeft size={14} aria-hidden="true" />
          </IconButton>
          <IconButton
            size="sm"
            label="Переместить ниже"
            onClick={() => onMove(app, 1)}
          >
            <ArrowRight size={14} aria-hidden="true" />
          </IconButton>
          <IconButton size="sm" label="Изменить" onClick={() => onEdit(app)}>
            <Pencil size={14} aria-hidden="true" />
          </IconButton>
          <IconButton
            size="sm"
            label={app.pinned ? 'Убрать из избранного' : 'В избранное'}
            onClick={() => onTogglePin(app)}
          >
            {app.pinned ? <PinOff size={14} aria-hidden="true" /> : <Pin size={14} aria-hidden="true" />}
          </IconButton>
          <IconButton size="sm" label="Удалить" tone="danger" onClick={() => onDelete(app)}>
            <Trash2 size={14} aria-hidden="true" />
          </IconButton>
        </div>
      ) : null}
    </div>
  )
}
