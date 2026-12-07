import { useEffect, useRef, useState } from 'react'
import { Check, KeyRound, LogIn, LogOut, Pencil, Search, Settings as SettingsIcon, ShieldCheck } from 'lucide-react'
import { useAuth } from '../../state/auth-context'
import { useConfig } from '../../state/config-context'
import { navigate } from '../../lib/route'
import { cn } from '../../lib/format'
import { Logo } from '../brand/Logo'
import { Clock } from './Clock'

interface HeaderProps {
  onSearch: () => void
  editMode: boolean
  onToggleEdit: () => void
}

export function Header({ onSearch, editMode, onToggleEdit }: HeaderProps) {
  const auth = useAuth()
  const { config } = useConfig()
  const [menuOpen, setMenuOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  const showClock = config?.settings.layout.showHeaderClock ?? true
  const showSearch = config?.settings.layout.showHeaderSearch ?? true
  const authenticated = auth.status?.authenticated ?? false
  const configured = auth.status?.configured ?? false

  useEffect(() => {
    if (!menuOpen) return
    const onClick = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false)
    }
    document.addEventListener('mousedown', onClick)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onClick)
      document.removeEventListener('keydown', onKey)
    }
  }, [menuOpen])

  return (
    <header className="site-header">
      <div className="header-inner">
        <a className="brand" href="#/" aria-label="Orpheus Home — на главную">
          <span className="brand-mark">
            <Logo size={30} />
          </span>
          <span className="brand-copy">
            <span className="brand-name">ORPHEUS</span>
            <span className="brand-sub">home node</span>
          </span>
        </a>

        <div className="header-spacer" />

        {showClock ? (
          <div className="header-clock">
            <Clock showDate showSeconds />
          </div>
        ) : null}

        <div className="header-actions">
          {showSearch ? (
            <button type="button" className="header-search" onClick={onSearch} title="Поиск (Ctrl+K)">
              <Search size={16} aria-hidden="true" />
              <span className="header-search-label">Поиск</span>
              <kbd className="kbd">/</kbd>
            </button>
          ) : (
            <button
              type="button"
              className="icon-button header-icon-only"
              onClick={onSearch}
              aria-label="Поиск"
              title="Поиск"
            >
              <Search size={17} aria-hidden="true" />
            </button>
          )}

          <button
            type="button"
            className={cn('header-action', editMode && 'is-active')}
            onClick={onToggleEdit}
            title={editMode ? 'Выйти из режима редактирования' : 'Режим редактирования'}
            aria-pressed={editMode}
          >
            {editMode ? <Check size={17} aria-hidden="true" /> : <Pencil size={17} aria-hidden="true" />}
            <span className="header-action-label">{editMode ? 'Готово' : 'Правка'}</span>
          </button>

          <a
            className="icon-button"
            href="#/settings"
            aria-label="Настройки"
            title="Настройки"
          >
            <SettingsIcon size={17} aria-hidden="true" />
          </a>

          <div className="account-menu" ref={menuRef}>
            <button
              type="button"
              className={cn('account-trigger', authenticated && 'is-authenticated')}
              onClick={() => {
                if (!authenticated) {
                  auth.openAuth()
                  return
                }
                setMenuOpen((value) => !value)
              }}
              title={
                authenticated
                  ? 'Сессия администратора активна'
                  : configured
                    ? 'Войти как администратор'
                    : 'Настроить администратора'
              }
              aria-label={authenticated ? 'Меню администратора' : 'Войти'}
              aria-expanded={menuOpen}
            >
              {authenticated ? (
                <ShieldCheck size={18} aria-hidden="true" />
              ) : configured ? (
                <LogIn size={18} aria-hidden="true" />
              ) : (
                <KeyRound size={18} aria-hidden="true" />
              )}
              <span className="account-state" aria-hidden="true" />
            </button>
            {menuOpen ? (
              <div className="account-popover" role="menu">
                <div className="account-popover-head">
                  <ShieldCheck size={15} aria-hidden="true" />
                  <span>Администратор</span>
                </div>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false)
                    navigate('/settings')
                  }}
                >
                  <SettingsIcon size={15} aria-hidden="true" />
                  Настройки и пароль
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="danger-item"
                  onClick={() => {
                    setMenuOpen(false)
                    void auth.logout()
                  }}
                >
                  <LogOut size={15} aria-hidden="true" />
                  Выйти
                </button>
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </header>
  )
}
