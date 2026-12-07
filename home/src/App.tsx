import { useCallback, useEffect, useRef, useState } from 'react'
import { Command, CornerDownLeft, Pencil, Search, Settings as SettingsIcon } from 'lucide-react'
import { ToastProvider } from './state/ToastProvider'
import { AuthProvider } from './state/AuthProvider'
import { ConfigProvider } from './state/ConfigProvider'
import { StatusProvider, useStatus } from './state/StatusProvider'
import { useAuth } from './state/auth-context'
import { useConfig } from './state/config-context'
import { Header } from './components/layout/Header'
import { CommandPalette } from './components/search/CommandPalette'
import { Modal } from './components/ui/Modal'
import { Logo } from './components/brand/Logo'
import { HomePage } from './pages/HomePage'
import { SettingsPage } from './pages/SettingsPage'
import { navigate, useHashRoute } from './lib/route'
import { applySettings } from './lib/theme'
import { cn } from './lib/format'

function ShortcutRow({ keys, label }: { keys: string[]; label: string }) {
  return (
    <div className="shortcut-row">
      <span className="shortcut-keys">
        {keys.map((key) => (
          <kbd key={key} className="kbd">
            {key}
          </kbd>
        ))}
      </span>
      <span>{label}</span>
    </div>
  )
}

function Footer() {
  const { config, source, error, loading } = useConfig()
  const { status, loading: statusLoading } = useStatus()
  const settings = config?.settings
  if (!settings?.layout.showFooter) return null
  const online = status?.enabled
    ? Object.values(status.apps).filter((entry) => entry.state === 'online').length
    : null
  return (
    <footer className="site-footer">
      <div className="footer-inner">
        <div className="footer-brand">
          <Logo size={16} />
          <span>Orpheus Home</span>
          {config ? <span className="footer-rev">rev {config.revision}</span> : null}
        </div>
        {settings.behavior.showHints ? (
          <div className="footer-hints">
            <span>
              <kbd className="kbd">/</kbd> поиск
            </span>
            <span>
              <kbd className="kbd">Ctrl</kbd>
              <kbd className="kbd">K</kbd> палитра
            </span>
            <span>
              <kbd className="kbd">?</kbd> клавиши
            </span>
          </div>
        ) : null}
        <div className={cn('footer-source', error && 'is-error')}>
          <span className={cn('live-dot', source === 'cache' && 'is-idle')} aria-hidden="true" />
          {loading
            ? 'синхронизация'
            : source === 'cache'
              ? 'локальная копия'
              : source === 'server'
                ? 'сервер'
                : 'ожидание'}
          {online !== null ? (
            <>
              <span className="footer-sep">·</span>
              {statusLoading && !status ? 'проверка' : `${online} онлайн`}
            </>
          ) : null}
        </div>
      </div>
    </footer>
  )
}

function Shell() {
  const auth = useAuth()
  const { config, loading: configLoading } = useConfig()
  const route = useHashRoute()
  const [editMode, setEditMode] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [helpOpen, setHelpOpen] = useState(false)
  const autoFocusDone = useRef(false)

  useEffect(() => {
    if (config) applySettings(config.settings)
  }, [config])

  useEffect(() => {
    if (route !== '/') setEditMode(false)
  }, [route])

  const toggleEdit = useCallback(async () => {
    if (editMode) {
      setEditMode(false)
      return
    }
    const authenticated = await auth.ensureAuth()
    if (!authenticated) return
    if (route !== '/') navigate('/')
    setEditMode(true)
  }, [auth, editMode, route])

  const openSearch = useCallback(() => setPaletteOpen(true), [])

  useEffect(() => {
    if (!config || configLoading || autoFocusDone.current) return
    autoFocusDone.current = true
    if (config.settings.behavior.autoFocusSearch && route === '/') {
      const timer = window.setTimeout(() => setPaletteOpen(true), 350)
      return () => window.clearTimeout(timer)
    }
  }, [config, configLoading, route])

  useEffect(() => {
    if (!config?.settings.behavior.hotkeys) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return
      const target = event.target as HTMLElement | null
      const typing =
        Boolean(target?.closest('input, textarea, select, [contenteditable="true"]')) ?? false
      const modifier = event.ctrlKey || event.metaKey || event.altKey

      if ((event.ctrlKey || event.metaKey) && event.key.toLocaleLowerCase('en') === 'k') {
        event.preventDefault()
        setPaletteOpen(true)
        return
      }
      if (typing || modifier) return

      if (event.key === '/' && !event.shiftKey) {
        event.preventDefault()
        setPaletteOpen(true)
        return
      }
      if (event.key === '?') {
        event.preventDefault()
        setHelpOpen(true)
        return
      }
      if (event.key.toLocaleLowerCase('en') === 'e') {
        event.preventDefault()
        void toggleEdit()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [config?.settings.behavior.hotkeys, toggleEdit])

  return (
    <div className="app-shell">
      <Header onSearch={openSearch} editMode={editMode} onToggleEdit={() => void toggleEdit()} />

      <main className="app-main">
        {route === '/settings' ? (
          <SettingsPage onBack={() => navigate('/')} />
        ) : (
          <HomePage editMode={editMode} onToggleEdit={() => void toggleEdit()} onOpenSearch={openSearch} />
        )}
      </main>

      <Footer />

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onOpenSettings={() => navigate('/settings')}
        onToggleEdit={() => void toggleEdit()}
        onOpenHelp={() => setHelpOpen(true)}
        editMode={editMode}
      />

      <Modal
        open={helpOpen}
        onClose={() => setHelpOpen(false)}
        size="sm"
        title="Горячие клавиши"
        description="Управление рассчитано на клавиатуру, но всё доступно и мышью."
      >
        <div className="shortcut-list">
          <ShortcutRow keys={['/']} label="Открыть поиск по каталогу" />
          <ShortcutRow keys={['Ctrl', 'K']} label="Открыть палитру с любой страницы" />
          <ShortcutRow keys={['↑', '↓']} label="Перемещаться по результатам" />
          <ShortcutRow keys={['Enter']} label="Открыть выбранный сервис" />
          <ShortcutRow keys={['Esc']} label="Закрыть окно или палитру" />
          <ShortcutRow keys={['E']} label="Включить или выключить режим правки" />
          <ShortcutRow keys={['?']} label="Показать эту справку" />
        </div>
        <div className="shortcut-footer">
          <span>
            <Search size={14} aria-hidden="true" /> Поиск ищет по названию, описанию и категории.
          </span>
          <span>
            <Pencil size={14} aria-hidden="true" /> Режим правки требует входа администратора.
          </span>
          <span>
            <SettingsIcon size={14} aria-hidden="true" /> Настройки доступны по адресу{' '}
            <code>#/settings</code>.
          </span>
        </div>
        <div className="shortcut-tip">
          <Command size={13} aria-hidden="true" />
          На macOS вместо Ctrl работает ⌘.
          <CornerDownLeft size={13} aria-hidden="true" />
          Enter открывает активный элемент.
        </div>
      </Modal>
    </div>
  )
}

export function App() {
  return (
    <ToastProvider>
      <AuthProvider>
        <ConfigProvider>
          <StatusProvider>
            <Shell />
          </StatusProvider>
        </ConfigProvider>
      </AuthProvider>
    </ToastProvider>
  )
}
