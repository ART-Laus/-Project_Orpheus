import { useEffect, useMemo, useState } from 'react'
import {
  AlertTriangle,
  Check,
  LockKeyhole,
  Plus,
  RefreshCw,
  Search,
  Star,
  Terminal,
} from 'lucide-react'
import type { AppEntry, Category, Config } from '../../shared/types'
import {
  addApp,
  addCategory,
  moveAppWithinCategory,
  moveCategory,
  removeApp,
  removeCategory,
  reorderApp,
  togglePinned,
  updateApp,
  updateCategory,
} from '../../shared/operations'
import { useAuth } from '../state/auth-context'
import { useConfig } from '../state/config-context'
import { useStatus } from '../state/StatusProvider'
import { categoryCountLabel, cn, formatLongDate, pluralRu, serviceCountLabel } from '../lib/format'
import { AppCard } from '../components/apps/AppCard'
import { CategorySection } from '../components/apps/CategorySection'
import { AppForm, type AppFormValue } from '../components/editor/AppForm'
import { CategoryDeleteDialog } from '../components/editor/CategoryDeleteDialog'
import { CategoryForm, type CategoryFormValue } from '../components/editor/CategoryForm'
import { ConfirmDialog } from '../components/ui/ConfirmDialog'
import { Button } from '../components/ui/Button'
import { StatusDot } from '../components/ui/StatusDot'

const COLLAPSE_KEY = 'orpheus.home.collapsed.v1'

function loadCollapsed(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(COLLAPSE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, boolean>) : {}
  } catch {
    return {}
  }
}

function greeting(hour: number): string {
  if (hour < 6) return 'Доброй ночи'
  if (hour < 12) return 'Доброе утро'
  if (hour < 18) return 'Добрый день'
  return 'Добрый вечер'
}

function appsForCategory(config: Config, categoryId: string): AppEntry[] {
  return config.apps.filter((app) => app.categoryId === categoryId)
}

interface HomePageProps {
  editMode: boolean
  onToggleEdit: () => void
  onOpenSearch: () => void
}

type AppDialog = { open: boolean; app: AppEntry | null; defaultCategoryId?: string }
type CategoryDialog = { open: boolean; category: Category | null }

export function HomePage({ editMode, onToggleEdit, onOpenSearch }: HomePageProps) {
  const auth = useAuth()
  const { config, loading, error, source, refresh, mutate } = useConfig()
  const { status, loading: statusLoading, refresh: refreshStatus } = useStatus()
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>(loadCollapsed)
  const [appDialog, setAppDialog] = useState<AppDialog>({ open: false, app: null })
  const [categoryDialog, setCategoryDialog] = useState<CategoryDialog>({ open: false, category: null })
  const [deleteApp, setDeleteApp] = useState<AppEntry | null>(null)
  const [deleteCategory, setDeleteCategory] = useState<Category | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [refreshingStatus, setRefreshingStatus] = useState(false)
  const [showSetup, setShowSetup] = useState(true)

  useEffect(() => {
    try {
      localStorage.setItem(COLLAPSE_KEY, JSON.stringify(collapsed))
    } catch {
      // Non-critical.
    }
  }, [collapsed])

  useEffect(() => {
    if (!config) return
    setCollapsed((current) => {
      const ids = new Set(config.categories.map((category) => category.id))
      const next: Record<string, boolean> = {}
      for (const [id, value] of Object.entries(current)) if (ids.has(id)) next[id] = value
      return Object.keys(next).length === Object.keys(current).length ? current : next
    })
  }, [config])

  const settings = config?.settings
  const pinned = useMemo(
    () => (config ? config.apps.filter((app) => app.pinned) : []),
    [config],
  )

  const monitored = useMemo(() => {
    if (!config || !config.settings.status.enabled) return null
    const apps = config.apps.filter((app) => app.checkStatus)
    const states = status?.apps ?? {}
    const online = apps.filter((app) => states[app.id]?.state === 'online').length
    const offline = apps.filter((app) => states[app.id]?.state === 'offline').length
    return { total: apps.length, online, offline }
  }, [config, status])

  const toggleCollapse = (categoryId: string) => {
    setCollapsed((current) => ({ ...current, [categoryId]: !current[categoryId] }))
  }

  const submitApp = async (value: AppFormValue): Promise<boolean> => {
    if (!config) return false
    if (appDialog.app) {
      const id = appDialog.app.id
      const saved = await mutate(
        (current) => updateApp(current, id, value),
        { successMessage: 'Сервис обновлён' },
      )
      return saved !== null
    }
    const saved = await mutate(
      (current) => addApp(current, value).config,
      { successMessage: 'Сервис добавлен' },
    )
    return saved !== null
  }

  const submitCategory = async (value: CategoryFormValue): Promise<boolean> => {
    if (categoryDialog.category) {
      const id = categoryDialog.category.id
      const saved = await mutate(
        (current) => updateCategory(current, id, value),
        { successMessage: 'Категория обновлена' },
      )
      return saved !== null
    }
    const saved = await mutate(
      (current) => addCategory(current, value).config,
      { successMessage: 'Категория создана' },
    )
    return saved !== null
  }

  const confirmDeleteApp = async () => {
    if (!deleteApp) return
    setDeleting(true)
    const saved = await mutate((current) => removeApp(current, deleteApp.id), {
      successMessage: 'Сервис удалён',
    })
    setDeleting(false)
    if (saved) setDeleteApp(null)
  }

  const confirmDeleteCategory = async (moveToId: string | null) => {
    if (!deleteCategory) return
    setDeleting(true)
    const saved = await mutate((current) => removeCategory(current, deleteCategory.id, moveToId), {
      successMessage: 'Категория удалена',
    })
    setDeleting(false)
    if (saved) setDeleteCategory(null)
  }

  const handleDropApp = (appId: string, categoryId: string) => {
    void mutate((current) => reorderApp(current, appId, categoryId, Number.MAX_SAFE_INTEGER), {
      successMessage: 'Плитка перемещена',
    })
  }

  const handleMoveApp = (app: AppEntry, direction: -1 | 1) => {
    void mutate((current) => moveAppWithinCategory(current, app.id, direction))
  }

  const handleMoveCategory = (category: Category, direction: -1 | 1) => {
    void mutate((current) => moveCategory(current, category.id, direction))
  }

  const handleRefreshStatus = async () => {
    setRefreshingStatus(true)
    try {
      await refreshStatus()
    } finally {
      setRefreshingStatus(false)
    }
  }

  if (!config) {
    return (
      <div className="page page-home">
        {loading ? (
          <HomeSkeleton />
        ) : (
          <div className="fatal-state">
            <AlertTriangle size={26} aria-hidden="true" />
            <h1>Не удалось загрузить конфигурацию</h1>
            <p>{error ?? 'Сервер не отвечает и локальная копия отсутствует.'}</p>
            <Button variant="primary" onClick={() => void refresh()} leadingIcon={<RefreshCw size={16} />}>
              Повторить
            </Button>
          </div>
        )}
      </div>
    )
  }

  if (!settings) return null

  const needsSetup = auth.status !== null && !auth.status.configured && showSetup
  const offlineOnly = source === 'cache' && error

  return (
    <div className="page page-home">
      {offlineOnly ? (
        <div className="banner banner-warning">
          <AlertTriangle size={16} aria-hidden="true" />
          <div>
            <strong>Сервер недоступен</strong>
            <span>Показана сохранённая копия каталога. Изменения временно недоступны.</span>
          </div>
          <Button variant="ghost" size="sm" onClick={() => void refresh()}>
            Повторить
          </Button>
        </div>
      ) : null}

      {needsSetup ? (
        <div className="banner banner-setup">
          <LockKeyhole size={16} aria-hidden="true" />
          <div>
            <strong>Задайте пароль администратора</strong>
            <span>Он защитит добавление сервисов, настройки и резервные копии.</span>
          </div>
          <Button variant="primary" size="sm" onClick={auth.openAuth} leadingIcon={<LockKeyhole size={14} />}>
            Настроить
          </Button>
          <button
            type="button"
            className="banner-dismiss"
            onClick={() => setShowSetup(false)}
            aria-label="Скрыть напоминание"
          >
            ×
          </button>
        </div>
      ) : null}

      {editMode ? (
        <div className="edit-bar">
          <div className="edit-bar-state">
            <span className="live-dot" aria-hidden="true" />
            Режим редактирования
          </div>
          <div className="edit-bar-actions">
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setCategoryDialog({ open: true, category: null })}
              leadingIcon={<Plus size={15} />}
            >
              Категория
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setAppDialog({ open: true, app: null, defaultCategoryId: config.categories[0]?.id })}
              leadingIcon={<Plus size={15} />}
              disabled={config.categories.length === 0}
            >
              Сервис
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => void handleRefreshStatus()}
              loading={refreshingStatus}
              leadingIcon={<RefreshCw size={15} />}
              disabled={!settings.status.enabled}
            >
              Проверить статусы
            </Button>
            <Button size="sm" variant="primary" onClick={onToggleEdit} leadingIcon={<Check size={15} />}>
              Готово
            </Button>
          </div>
        </div>
      ) : null}

      <section className="hero">
        <div className="hero-copy">
          <div className="hero-eyebrow">
            <Terminal size={13} aria-hidden="true" />
            <span>ORPHEUS / HOME NODE</span>
            <span className="hero-eyebrow-line" aria-hidden="true" />
          </div>
          <h1>
            {greeting(new Date().getHours())}
            <span className="accent-dot">.</span>
          </h1>
          <p className="hero-meta">
            <span>{formatLongDate(new Date())}</span>
            <span className="meta-sep">/</span>
            <span>{serviceCountLabel(config.apps.length)}</span>
            <span className="meta-sep">/</span>
            <span>{categoryCountLabel(config.categories.length)}</span>
          </p>
          <button type="button" className="hero-search" onClick={onOpenSearch}>
            <Search size={17} aria-hidden="true" />
            <span className="hero-search-placeholder">Найти сервис, категорию или описание</span>
            <span className="hero-search-keys">
              <kbd className="kbd">Ctrl</kbd>
              <kbd className="kbd">K</kbd>
            </span>
          </button>
        </div>

        <div className="hero-panel" aria-label="Состояние каталога">
          <div className="hero-panel-head">
            <span>node.status</span>
            <span className="hero-panel-pulse" aria-hidden="true" />
          </div>
          {monitored ? (
            <>
              <div className="hero-metric">
                <span className="hero-metric-value">
                  {statusLoading && !status ? '—' : monitored.online}
                  <small>/{monitored.total}</small>
                </span>
                <span className="hero-metric-label">сервисов в сети</span>
              </div>
              <div className="hero-meter" aria-hidden="true">
                {monitored.total > 0
                  ? Array.from({ length: Math.min(monitored.total, 18) }, (_, index) => {
                      const app = config.apps.filter((entry) => entry.checkStatus)[index]
                      const state = app ? status?.apps[app.id]?.state : undefined
                      return (
                        <span
                          key={index}
                          className={cn(
                            'hero-meter-cell',
                            state === 'online' && 'is-online',
                            state === 'offline' && 'is-offline',
                          )}
                        />
                      )
                    })
                  : null}
              </div>
              <div className="hero-panel-foot">
                {monitored.offline > 0 ? (
                  <span className="hero-offline">
                    <StatusDot status={{ state: 'offline', checkedAt: status?.checkedAt ?? null, latencyMs: null }} enabled />
                    {monitored.offline} {pluralRu(monitored.offline, ['не отвечает', 'не отвечают', 'не отвечают'])}
                  </span>
                ) : (
                  <span>проверка каждые {settings.status.intervalSec} с</span>
                )}
              </div>
            </>
          ) : (
            <div className="hero-panel-off">
              <span>мониторинг выключен</span>
              <small>Включите проверку доступности в настройках.</small>
            </div>
          )}
        </div>
      </section>

      {settings.layout.showFavorites && pinned.length > 0 ? (
        <section className="category favorites-category">
          <div className="category-head">
            <span className="category-icon favorites-icon">
              <Star size={16} aria-hidden="true" />
            </span>
            <span className="category-title">Избранное</span>
            <span className="category-count">{pinned.length}</span>
            <span className="category-rule" aria-hidden="true" />
          </div>
          <div className="apps-grid">
            {pinned.map((app) => {
              const category = config.categories.find((item) => item.id === app.categoryId)
              if (!category) return null
              return (
                <AppCard
                  key={`fav-${app.id}`}
                  app={app}
                  category={category}
                  settings={settings}
                  status={status?.apps[app.id]}
                  editMode={editMode}
                  onEdit={(entry) => setAppDialog({ open: true, app: entry })}
                  onDelete={setDeleteApp}
                  onTogglePin={(entry) => void mutate((current) => togglePinned(current, entry.id))}
                  onMove={handleMoveApp}
                />
              )
            })}
          </div>
        </section>
      ) : null}

      <div className="categories">
        {config.categories.map((category, index) => (
          <CategorySection
            key={category.id}
            category={category}
            apps={appsForCategory(config, category.id)}
            settings={settings}
            statuses={status?.apps ?? null}
            index={index}
            total={config.categories.length}
            collapsed={Boolean(collapsed[category.id])}
            editMode={editMode}
            onToggleCollapse={toggleCollapse}
            onAddApp={(target) => setAppDialog({ open: true, app: null, defaultCategoryId: target.id })}
            onEditCategory={(target) => setCategoryDialog({ open: true, category: target })}
            onDeleteCategory={setDeleteCategory}
            onMoveCategory={handleMoveCategory}
            onDropApp={handleDropApp}
            onEditApp={(entry) => setAppDialog({ open: true, app: entry })}
            onDeleteApp={setDeleteApp}
            onTogglePinApp={(entry) => void mutate((current) => togglePinned(current, entry.id))}
            onMoveApp={handleMoveApp}
          />
        ))}

        {editMode ? (
          <button
            type="button"
            className="category-add"
            onClick={() => setCategoryDialog({ open: true, category: null })}
          >
            <Plus size={17} aria-hidden="true" />
            Новая категория
          </button>
        ) : null}
      </div>

      {config.categories.length === 0 ? (
        <div className="empty-state">
          <div className="empty-glyph" aria-hidden="true">
            <Terminal size={26} />
          </div>
          <h2>Каталог пока пуст</h2>
          <p>Создайте первую категорию и добавьте ссылки на сервисы Orpheus.</p>
          <Button variant="primary" onClick={() => setCategoryDialog({ open: true, category: null })} leadingIcon={<Plus size={16} />}>
            Создать категорию
          </Button>
        </div>
      ) : null}

      <AppForm
        open={appDialog.open}
        app={appDialog.app}
        categories={config.categories}
        defaultCategoryId={appDialog.defaultCategoryId}
        onClose={() => setAppDialog({ open: false, app: null })}
        onSubmit={submitApp}
      />

      <CategoryForm
        open={categoryDialog.open}
        category={categoryDialog.category}
        onClose={() => setCategoryDialog({ open: false, category: null })}
        onSubmit={submitCategory}
      />

      <ConfirmDialog
        open={Boolean(deleteApp)}
        title="Удалить сервис?"
        description={
          deleteApp
            ? `Плитка «${deleteApp.name}» будет удалена. Ссылка и параметры исчезнут из каталога.`
            : undefined
        }
        confirmLabel="Удалить"
        requireText={deleteApp?.name}
        busy={deleting}
        onCancel={() => setDeleteApp(null)}
        onConfirm={confirmDeleteApp}
      />

      <CategoryDeleteDialog
        open={Boolean(deleteCategory)}
        category={deleteCategory}
        categories={config.categories}
        appCount={
          deleteCategory ? config.apps.filter((app) => app.categoryId === deleteCategory.id).length : 0
        }
        busy={deleting}
        onCancel={() => setDeleteCategory(null)}
        onConfirm={confirmDeleteCategory}
      />
    </div>
  )
}

function HomeSkeleton() {
  return (
    <div className="skeleton-page" aria-label="Загрузка каталога">
      <div className="skeleton skeleton-hero" />
      {[0, 1].map((section) => (
        <div key={section} className="skeleton-section">
          <div className="skeleton skeleton-title" />
          <div className="skeleton-grid">
            {[0, 1, 2, 3].map((card) => (
              <div key={card} className="skeleton skeleton-card" />
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}
