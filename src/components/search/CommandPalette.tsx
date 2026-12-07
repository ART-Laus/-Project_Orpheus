import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowDown,
  ArrowUp,
  Check,
  CornerDownLeft,
  Keyboard,
  LockKeyhole,
  Pencil,
  Search,
  Settings as SettingsIcon,
  Star,
} from 'lucide-react'
import { splitHighlight, searchConfig } from '../../../shared/search'
import { useAuth } from '../../state/auth-context'
import { useConfig } from '../../state/config-context'
import { useStatus } from '../../state/StatusProvider'
import { AppGlyph, LucideGlyph } from '../icons/IconRenderer'
import { StatusDot } from '../ui/StatusDot'
import { cn } from '../../lib/format'

interface CommandPaletteProps {
  open: boolean
  onClose: () => void
  onOpenSettings: () => void
  onToggleEdit: () => void
  onOpenHelp: () => void
  editMode: boolean
}

type Item =
  | {
      kind: 'app'
      key: string
      name: string
      category: string
      appId: string
      url: string
      newTab: boolean
      pinned: boolean
      icon: ReactNode
      checkStatus: boolean
    }
  | {
      kind: 'command'
      key: string
      name: string
      hint: string
      icon: ReactNode
      run: () => void
    }

function Highlight({ text, query }: { text: string; query: string }) {
  return (
    <>
      {splitHighlight(text, query).map((part, index) =>
        part.match ? <mark key={index}>{part.text}</mark> : <span key={index}>{part.text}</span>,
      )}
    </>
  )
}

export function CommandPalette({
  open,
  onClose,
  onOpenSettings,
  onToggleEdit,
  onOpenHelp,
  editMode,
}: CommandPaletteProps) {
  const { config } = useConfig()
  const auth = useAuth()
  const { status } = useStatus()
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    setQuery('')
    setActive(0)
    const timer = window.setTimeout(() => inputRef.current?.focus(), 20)
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      window.clearTimeout(timer)
      document.body.style.overflow = previousOverflow
    }
  }, [open])

  const commands = useMemo<Item[]>(() => {
    const list: Item[] = [
      {
        kind: 'command',
        key: 'cmd-settings',
        name: 'Открыть настройки',
        hint: 'Внешний вид, раскладка, данные',
        icon: <SettingsIcon size={17} aria-hidden="true" />,
        run: onOpenSettings,
      },
      {
        kind: 'command',
        key: 'cmd-edit',
        name: editMode ? 'Выйти из режима редактирования' : 'Режим редактирования',
        hint: editMode ? 'Скрыть элементы управления' : 'Добавлять и менять сервисы',
        icon: editMode ? <Check size={17} aria-hidden="true" /> : <Pencil size={17} aria-hidden="true" />,
        run: onToggleEdit,
      },
      {
        kind: 'command',
        key: 'cmd-help',
        name: 'Горячие клавиши',
        hint: 'Клавиатурная навигация',
        icon: <Keyboard size={17} aria-hidden="true" />,
        run: onOpenHelp,
      },
    ]
    if (!auth.status?.authenticated) {
      list.push({
        kind: 'command',
        key: 'cmd-auth',
        name: auth.status?.configured ? 'Войти как администратор' : 'Настроить администратора',
        hint: 'Защита изменений конфигурации',
        icon: <LockKeyhole size={17} aria-hidden="true" />,
        run: auth.openAuth,
      })
    }
    return list
  }, [auth, editMode, onOpenHelp, onOpenSettings, onToggleEdit])

  const items = useMemo<Item[]>(() => {
    if (!config) return commands
    const trimmed = query.trim()
    const hits = searchConfig(config, trimmed, {
      descriptions: config.settings.behavior.searchDescriptions,
      categories: config.settings.behavior.searchCategories,
      limit: trimmed ? 40 : 8,
    })
    const apps: Item[] = hits
      .filter((hit) => trimmed || hit.app.pinned)
      .map((hit) => ({
        kind: 'app',
        key: `app-${hit.app.id}`,
        name: hit.app.name,
        category: hit.category.name,
        appId: hit.app.id,
        url: hit.app.url,
        newTab:
          hit.app.newTab === 'new' ||
          (hit.app.newTab === 'inherit' && config.settings.behavior.openInNewTab),
        pinned: hit.app.pinned,
        checkStatus: hit.app.checkStatus,
        icon: <AppGlyph icon={hit.app.icon} name={hit.app.name} size={20} />,
      }))
    const normalized = trimmed.toLocaleLowerCase('ru')
    const matchingCommands = commands.filter(
      (command) =>
        command.kind === 'command' &&
        (!normalized ||
          command.name.toLocaleLowerCase('ru').includes(normalized) ||
          command.hint.toLocaleLowerCase('ru').includes(normalized)),
    )
    return [...apps, ...matchingCommands]
  }, [commands, config, query])

  useEffect(() => {
    setActive(0)
  }, [query])

  useEffect(() => {
    if (active >= items.length) setActive(Math.max(0, items.length - 1))
  }, [active, items.length])

  useEffect(() => {
    const element = listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)
    element?.scrollIntoView({ block: 'nearest' })
  }, [active])

  if (!open) return null

  const activate = (item: Item | undefined) => {
    if (!item) return
    onClose()
    if (item.kind === 'command') {
      item.run()
      return
    }
    if (item.newTab) window.open(item.url, '_blank', 'noopener,noreferrer')
    else window.location.assign(item.url)
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActive((value) => (items.length === 0 ? 0 : (value + 1) % items.length))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActive((value) => (items.length === 0 ? 0 : (value - 1 + items.length) % items.length))
    } else if (event.key === 'Home') {
      event.preventDefault()
      setActive(0)
    } else if (event.key === 'End') {
      event.preventDefault()
      setActive(Math.max(0, items.length - 1))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      activate(items[active])
    } else if (event.key === 'Escape') {
      event.preventDefault()
      onClose()
    }
  }

  return createPortal(
    <div
      className="palette-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className="palette" role="dialog" aria-modal="true" aria-label="Поиск по сервисам">
        <div className="palette-input-row">
          <Search size={18} className="palette-search-icon" aria-hidden="true" />
          <input
            ref={inputRef}
            className="palette-input"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Найти сервис, описание или категорию…"
            aria-label="Поиск"
            aria-autocomplete="list"
            aria-controls="palette-results"
            aria-activedescendant={items[active] ? `palette-item-${active}` : undefined}
            role="combobox"
            aria-expanded="true"
            spellCheck={false}
            autoComplete="off"
          />
          <kbd className="kbd">Esc</kbd>
        </div>

        <div className="palette-results" id="palette-results" role="listbox" ref={listRef}>
          {items.length === 0 ? (
            <div className="palette-empty">
              <span className="palette-empty-mark">∅</span>
              <p>Ничего не найдено</p>
              <span>Попробуйте другое название или категорию.</span>
            </div>
          ) : (
            items.map((item, index) => {
              const isActive = index === active
              if (item.kind === 'command') {
                return (
                  <button
                    key={item.key}
                    type="button"
                    id={`palette-item-${index}`}
                    data-index={index}
                    role="option"
                    aria-selected={isActive}
                    className={cn('palette-item', 'is-command', isActive && 'is-active')}
                    onMouseMove={() => setActive(index)}
                    onClick={() => activate(item)}
                  >
                    <span className="palette-item-icon">{item.icon}</span>
                    <span className="palette-item-copy">
                      <span className="palette-item-name">{item.name}</span>
                      <span className="palette-item-meta">{item.hint}</span>
                    </span>
                    <span className="palette-item-kind">команда</span>
                  </button>
                )
              }
              return (
                <button
                  key={item.key}
                  type="button"
                  id={`palette-item-${index}`}
                  data-index={index}
                  role="option"
                  aria-selected={isActive}
                  className={cn('palette-item', isActive && 'is-active')}
                  onMouseMove={() => setActive(index)}
                  onClick={() => activate(item)}
                >
                  <span
                    className="palette-item-icon palette-app-icon"
                    style={{ '--tile-accent': 'var(--accent)' } as CSSProperties}
                  >
                    {item.icon}
                  </span>
                  <span className="palette-item-copy">
                    <span className="palette-item-name">
                      <Highlight text={item.name} query={query} />
                    </span>
                    <span className="palette-item-meta">
                      {item.category}
                      {item.pinned ? (
                        <>
                          <span className="meta-dot">·</span>
                          <Star size={10} aria-hidden="true" /> избранное
                        </>
                      ) : null}
                    </span>
                  </span>
                  {status?.enabled && item.checkStatus ? (
                    <StatusDot status={status.apps[item.appId]} enabled />
                  ) : null}
                  {isActive ? <CornerDownLeft size={14} className="palette-enter" aria-hidden="true" /> : null}
                </button>
              )
            })
          )}
        </div>

        <div className="palette-footer">
          <span>
            <kbd className="kbd">
              <ArrowUp size={10} />
            </kbd>
            <kbd className="kbd">
              <ArrowDown size={10} />
            </kbd>
            выбор
          </span>
          <span>
            <kbd className="kbd">Enter</kbd> открыть
          </span>
          <span className="palette-footer-spacer" />
          <span className="palette-footer-brand">
            <LucideGlyph name="Terminal" size={12} /> orpheus
          </span>
        </div>
      </div>
    </div>,
    document.body,
  )
}
