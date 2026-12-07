import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react'
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Check,
  Database,
  Download,
  FileJson,
  KeyRound,
  LayoutGrid,
  LogIn,
  LogOut,
  Palette,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Upload,
} from 'lucide-react'
import type { BackupInfo, Config, GridColumns, Settings } from '../../shared/types'
import { cloneSettings } from '../../shared/defaults'
import { parseConfig, parseSettings } from '../../shared/validation'
import { updateSettings } from '../../shared/operations'
import { api, ApiRequestError } from '../lib/api'
import { applySettings } from '../lib/theme'
import { cn, formatBytes } from '../lib/format'
import { useAuth } from '../state/auth-context'
import { useConfig } from '../state/config-context'
import { useToast } from '../state/ToastProvider'
import { Button, IconButton } from '../components/ui/Button'
import { Field, Segmented, Select, Slider, TextInput, Toggle } from '../components/ui/Field'
import { ConfirmDialog } from '../components/ui/ConfirmDialog'

const NAV_ITEMS = [
  { id: 'appearance', label: 'Внешний вид', icon: Palette },
  { id: 'layout', label: 'Раскладка', icon: LayoutGrid },
  { id: 'behavior', label: 'Поведение', icon: SlidersHorizontal },
  { id: 'status', label: 'Мониторинг', icon: Activity },
  { id: 'data', label: 'Данные', icon: Database },
  { id: 'account', label: 'Аккаунт', icon: ShieldCheck },
] as const

function formatStamp(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'short' }).format(date)
}

function SettingsSection({
  id,
  icon,
  title,
  description,
  children,
}: {
  id: string
  icon: typeof Palette
  title: string
  description: ReactNode
  children: ReactNode
}) {
  const Icon = icon
  return (
    <section className="settings-card" id={id}>
      <header className="settings-card-head">
        <span className="settings-card-icon">
          <Icon size={18} aria-hidden="true" />
        </span>
        <div>
          <h2>{title}</h2>
          <p>{description}</p>
        </div>
      </header>
      <div className="settings-card-body">{children}</div>
    </section>
  )
}

interface SettingsPageProps {
  onBack: () => void
}

export function SettingsPage({ onBack }: SettingsPageProps) {
  const auth = useAuth()
  const toast = useToast()
  const { config, mutate, replaceConfig, adoptConfig } = useConfig()
  const [draft, setDraft] = useState<Settings | null>(null)
  const [baseline, setBaseline] = useState<Settings | null>(null)
  const [savingSettings, setSavingSettings] = useState(false)
  const [importError, setImportError] = useState<string[] | null>(null)
  const [pendingImport, setPendingImport] = useState<Config | null>(null)
  const [backups, setBackups] = useState<BackupInfo[] | null>(null)
  const [backupsError, setBackupsError] = useState<string | null>(null)
  const [backupsLoading, setBackupsLoading] = useState(false)
  const [busyAction, setBusyAction] = useState<string | null>(null)
  const [restoreTarget, setRestoreTarget] = useState<BackupInfo | null>(null)
  const [removeTarget, setRemoveTarget] = useState<BackupInfo | null>(null)
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [passwordError, setPasswordError] = useState<string | null>(null)
  const [changingPassword, setChangingPassword] = useState(false)
  const importRef = useRef<HTMLInputElement>(null)
  const configRef = useRef<Config | null>(config)
  configRef.current = config

  useEffect(() => {
    if (config && !draft) {
      setDraft(cloneSettings(config.settings))
      setBaseline(cloneSettings(config.settings))
    }
  }, [config, draft])

  useEffect(() => {
    const revision = config?.revision
    if (!config || !draft || !baseline || revision === undefined) return
    if (
      JSON.stringify(draft) === JSON.stringify(baseline) &&
      JSON.stringify(baseline) !== JSON.stringify(config.settings)
    ) {
      setDraft(cloneSettings(config.settings))
      setBaseline(cloneSettings(config.settings))
    }
    // Only resynchronise when the server revision changes, never mid-edit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config?.revision])

  useEffect(() => {
    if (draft) applySettings(draft)
  }, [draft])

  useEffect(() => {
    return () => {
      if (configRef.current) applySettings(configRef.current.settings)
    }
  }, [])

  const dirty = Boolean(draft && baseline && JSON.stringify(draft) !== JSON.stringify(baseline))

  useEffect(() => {
    if (!dirty) return
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [dirty])

  const loadBackups = useCallback(async () => {
    if (!auth.status?.authenticated) {
      setBackups(null)
      setBackupsError(null)
      return
    }
    setBackupsLoading(true)
    try {
      const result = await api.listBackups()
      setBackups(result.backups)
      setBackupsError(null)
    } catch (caught) {
      setBackupsError(caught instanceof Error ? caught.message : 'Не удалось загрузить резервные копии')
    } finally {
      setBackupsLoading(false)
    }
  }, [auth.status?.authenticated])

  useEffect(() => {
    void loadBackups()
  }, [loadBackups])

  if (!config) {
    return (
      <div className="page page-settings">
        <div className="fatal-state">
          <AlertTriangle size={26} aria-hidden="true" />
          <h1>Конфигурация недоступна</h1>
          <p>Настройки появятся, когда сервер вернёт каталог.</p>
          <Button variant="secondary" onClick={onBack} leadingIcon={<ArrowLeft size={16} />}>
            На главную
          </Button>
        </div>
      </div>
    )
  }

  if (!draft || !baseline) {
    return (
      <div className="page page-settings">
        <div className="settings-loading">Загружаем настройки…</div>
      </div>
    )
  }

  const patch = <K extends keyof Settings>(section: K, value: Partial<Settings[K]>) => {
    setDraft((current) =>
      current
        ? ({ ...current, [section]: { ...current[section], ...value } } as Settings)
        : current,
    )
  }

  const ensureAuth = async (): Promise<boolean> => auth.ensureAuth()

  const saveSettings = async () => {
    const parsed = parseSettings(draft)
    if (!parsed.ok) {
      toast.push('error', parsed.errors[0] ?? 'Настройки не прошли проверку')
      return
    }
    if (!(await ensureAuth())) return
    setSavingSettings(true)
    const saved = await mutate((current) => updateSettings(current, parsed.value), {
      successMessage: 'Настройки сохранены',
    })
    setSavingSettings(false)
    if (saved) setBaseline(cloneSettings(parsed.value))
  }

  const discard = () => {
    setDraft(cloneSettings(baseline))
    toast.push('info', 'Несохранённые изменения отменены')
  }

  const exportConfig = async () => {
    if (!(await ensureAuth())) return
    setBusyAction('export')
    try {
      await api.exportConfig()
    } catch (caught) {
      toast.push('error', caught instanceof Error ? caught.message : 'Не удалось экспортировать данные')
    } finally {
      setBusyAction(null)
    }
  }

  const createBackup = async () => {
    if (!(await ensureAuth())) return
    setBusyAction('backup')
    try {
      const result = await api.createBackup()
      setBackups(result.backups)
      toast.push('success', 'Резервная копия создана')
    } catch (caught) {
      toast.push('error', caught instanceof Error ? caught.message : 'Не удалось создать копию')
    } finally {
      setBusyAction(null)
    }
  }

  const readImportFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setImportError(null)
    try {
      const text = await file.text()
      const parsedJson = JSON.parse(text) as unknown
      const candidate =
        typeof parsedJson === 'object' && parsedJson !== null && 'config' in parsedJson
          ? (parsedJson as { config: unknown }).config
          : parsedJson
      const result = parseConfig(candidate)
      if (!result.ok) {
        setImportError(result.errors.slice(0, 8))
        toast.push('error', 'Файл импорта не прошёл проверку')
        return
      }
      setPendingImport(result.value)
    } catch (caught) {
      setImportError([caught instanceof Error ? caught.message : 'Не удалось прочитать файл'])
      toast.push('error', 'Не удалось прочитать файл импорта')
    }
  }

  const confirmImport = async () => {
    if (!pendingImport) return
    if (!(await ensureAuth())) return
    setBusyAction('import')
    try {
      const saved = await replaceConfig(pendingImport, true)
      setDraft(cloneSettings(saved.settings))
      setBaseline(cloneSettings(saved.settings))
      setPendingImport(null)
      toast.push('success', 'Конфигурация импортирована')
    } catch (caught) {
      toast.push('error', caught instanceof Error ? caught.message : 'Не удалось импортировать конфигурацию')
    } finally {
      setBusyAction(null)
    }
  }

  const restoreBackup = async () => {
    if (!restoreTarget) return
    setBusyAction('restore')
    try {
      const result = await api.restoreBackup(restoreTarget.name)
      adoptConfig(result.config)
      setDraft(cloneSettings(result.config.settings))
      setBaseline(cloneSettings(result.config.settings))
      setRestoreTarget(null)
      toast.push('success', 'Конфигурация восстановлена из копии')
      await loadBackups()
    } catch (caught) {
      toast.push('error', caught instanceof Error ? caught.message : 'Не удалось восстановить конфигурацию')
    } finally {
      setBusyAction(null)
    }
  }

  const removeBackup = async () => {
    if (!removeTarget) return
    setBusyAction('remove-backup')
    try {
      await api.deleteBackup(removeTarget.name)
      setRemoveTarget(null)
      toast.push('success', 'Резервная копия удалена')
      await loadBackups()
    } catch (caught) {
      toast.push('error', caught instanceof Error ? caught.message : 'Не удалось удалить копию')
    } finally {
      setBusyAction(null)
    }
  }

  const downloadBackup = async (backup: BackupInfo) => {
    if (!(await ensureAuth())) return
    try {
      await api.downloadBackup(backup.name)
    } catch (caught) {
      toast.push('error', caught instanceof Error ? caught.message : 'Не удалось скачать копию')
    }
  }

  const changePassword = async (event: FormEvent) => {
    event.preventDefault()
    setPasswordError(null)
    if (!currentPassword) {
      setPasswordError('Введите текущий пароль')
      return
    }
    if (newPassword.length < 8) {
      setPasswordError('Новый пароль должен содержать минимум 8 символов')
      return
    }
    if (newPassword !== confirmPassword) {
      setPasswordError('Новые пароли не совпадают')
      return
    }
    setChangingPassword(true)
    try {
      await auth.changePassword(currentPassword, newPassword)
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
    } catch (caught) {
      setPasswordError(
        caught instanceof ApiRequestError ? caught.message : 'Не удалось сменить пароль',
      )
    } finally {
      setChangingPassword(false)
    }
  }

  const scrollTo = (id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  const handleBack = () => {
    if (dirty && !window.confirm('Есть несохранённые изменения. Выйти без сохранения?')) return
    onBack()
  }

  const authenticated = auth.status?.authenticated ?? false
  const configured = auth.status?.configured ?? false
  const monitoredCount = config.apps.filter((app) => app.checkStatus).length

  return (
    <div className="page page-settings">
      <div className="settings-head">
        <button type="button" className="settings-back" onClick={handleBack}>
          <ArrowLeft size={16} aria-hidden="true" />
          На главную
        </button>
        <div className="settings-heading">
          <div className="hero-eyebrow">
            <SlidersHorizontal size={13} aria-hidden="true" />
            <span>ORPHEUS / SETTINGS</span>
            <span className="hero-eyebrow-line" aria-hidden="true" />
          </div>
          <h1>
            Настройки<span className="accent-dot">.</span>
          </h1>
          <p>Внешний вид, раскладка, мониторинг и резервные копии каталога.</p>
        </div>
        <div className={cn('settings-session', authenticated && 'is-authenticated')}>
          {authenticated ? <ShieldCheck size={15} aria-hidden="true" /> : <KeyRound size={15} aria-hidden="true" />}
          <span>{authenticated ? 'Сессия администратора' : configured ? 'Только чтение' : 'Нет пароля'}</span>
          {!authenticated ? (
            <button type="button" className="text-button" onClick={auth.openAuth}>
              Войти
            </button>
          ) : null}
        </div>
      </div>

      <div className="settings-layout">
        <aside className="settings-nav" aria-label="Разделы настроек">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon
            return (
              <button key={item.id} type="button" onClick={() => scrollTo(item.id)}>
                <Icon size={15} aria-hidden="true" />
                {item.label}
              </button>
            )
          })}
        </aside>

        <div className="settings-sections">
          <SettingsSection
            id="appearance"
            icon={Palette}
            title="Внешний вид"
            description="Тема, плотность и характер поверхностей. Изменения сразу видны в предпросмотре."
          >
            <div className="theme-choices">
              <button
                type="button"
                className={cn('theme-choice', draft.appearance.theme === 'verdant' && 'is-active')}
                onClick={() => patch('appearance', { theme: 'verdant' })}
              >
                <span className="theme-swatch theme-swatch-verdant">
                  <i />
                  <i />
                  <i />
                </span>
                <span>
                  <strong>Verdant</strong>
                  <small>Зелёный терминал</small>
                </span>
                {draft.appearance.theme === 'verdant' ? <Check size={15} aria-hidden="true" /> : null}
              </button>
              <button
                type="button"
                className={cn('theme-choice', draft.appearance.theme === 'amethyst' && 'is-active')}
                onClick={() => patch('appearance', { theme: 'amethyst' })}
              >
                <span className="theme-swatch theme-swatch-amethyst">
                  <i />
                  <i />
                  <i />
                </span>
                <span>
                  <strong>Amethyst</strong>
                  <small>Фиолетовый сумрак</small>
                </span>
                {draft.appearance.theme === 'amethyst' ? <Check size={15} aria-hidden="true" /> : null}
              </button>
            </div>

            <div className="settings-grid two">
              <Segmented
                ariaLabel="Фон"
                label="Фон"
                value={draft.appearance.background}
                onChange={(value) => patch('appearance', { background: value })}
                options={[
                  { value: 'aurora', label: 'Aurora', hint: 'Мягкое свечение' },
                  { value: 'grid', label: 'Grid', hint: 'Терминальная сетка' },
                  { value: 'plain', label: 'Plain', hint: 'Ровный фон' },
                ]}
              />
              <Segmented
                ariaLabel="Размер плиток"
                label="Размер плиток"
                value={draft.appearance.tileSize}
                onChange={(value) => patch('appearance', { tileSize: value })}
                options={[
                  { value: 'compact', label: 'Компактный' },
                  { value: 'cozy', label: 'Средний' },
                  { value: 'roomy', label: 'Крупный' },
                ]}
              />
            </div>

            <Segmented
              ariaLabel="Плотность интерфейса"
              label="Плотность"
              value={draft.appearance.density}
              onChange={(value) => patch('appearance', { density: value })}
              options={[
                { value: 'compact', label: 'Плотно' },
                { value: 'comfortable', label: 'Обычно' },
                { value: 'spacious', label: 'Просторно' },
              ]}
            />

            <div className="settings-grid two">
              <Slider
                label="Скругление"
                min={4}
                max={28}
                value={draft.appearance.radius}
                onChange={(value) => patch('appearance', { radius: value })}
                format={(value) => `${value} px`}
              />
              <Slider
                label="Масштаб шрифта"
                min={0.85}
                max={1.2}
                step={0.01}
                value={draft.appearance.fontScale}
                onChange={(value) => patch('appearance', { fontScale: value })}
                format={(value) => `${Math.round(value * 100)}%`}
              />
            </div>
            <Slider
              label="Прозрачность поверхностей"
              min={0.5}
              max={1}
              step={0.02}
              value={draft.appearance.surfaceOpacity}
              onChange={(value) => patch('appearance', { surfaceOpacity: value })}
              format={(value) => `${Math.round(value * 100)}%`}
              hint="Ниже — более выраженное стекло. На мобильных лучше 86–100%."
            />
            <Toggle
              checked={draft.appearance.animations}
              onChange={(value) => patch('appearance', { animations: value })}
              label="Анимации"
              description="Плавные появления, свечение и переходы. Отключите для максимальной экономии."
            />
          </SettingsSection>

          <SettingsSection
            id="layout"
            icon={LayoutGrid}
            title="Раскладка"
            description="Сетка, ширина контента и видимость элементов главной страницы."
          >
            <div className="settings-grid two">
              <Field label="Колонки" htmlFor="layout-columns" hint="«Авто» подстраивается под ширину окна.">
                <Select
                  id="layout-columns"
                  value={String(draft.layout.columns)}
                  onChange={(event) =>
                    patch('layout', {
                      columns:
                        event.target.value === 'auto'
                          ? 'auto'
                          : (Number(event.target.value) as GridColumns),
                    })
                  }
                >
                  <option value="auto">Авто</option>
                  {[2, 3, 4, 5, 6].map((count) => (
                    <option key={count} value={count}>
                      {count}
                    </option>
                  ))}
                </Select>
              </Field>
              <Segmented
                ariaLabel="Ширина контента"
                label="Ширина контента"
                value={draft.layout.contentWidth}
                onChange={(value) => patch('layout', { contentWidth: value })}
                options={[
                  { value: 'narrow', label: 'Узкая' },
                  { value: 'wide', label: 'Широкая' },
                  { value: 'full', label: 'Вся' },
                ]}
              />
            </div>
            <div className="toggle-group">
              <Toggle
                checked={draft.layout.showCategoryTitles}
                onChange={(value) => patch('layout', { showCategoryTitles: value })}
                label="Заголовки категорий"
                description="Строка с названием, счётчиком и кнопкой сворачивания."
              />
              <Toggle
                checked={draft.layout.showDescriptions}
                onChange={(value) => patch('layout', { showDescriptions: value })}
                label="Описания сервисов"
                description="Показывать подпись под названием плитки."
              />
              <Toggle
                checked={draft.layout.showFavorites}
                onChange={(value) => patch('layout', { showFavorites: value })}
                label="Блок «Избранное»"
                description="Отдельная секция с закреплёнными сервисами сверху."
              />
              <Toggle
                checked={draft.layout.showHeaderClock}
                onChange={(value) => patch('layout', { showHeaderClock: value })}
                label="Часы в шапке"
                description="Дата и время в правом верхнем углу."
              />
              <Toggle
                checked={draft.layout.showHeaderSearch}
                onChange={(value) => patch('layout', { showHeaderSearch: value })}
                label="Поиск в шапке"
                description="Кнопка поиска. Горячие клавиши работают в любом случае."
              />
              <Toggle
                checked={draft.layout.showFooter}
                onChange={(value) => patch('layout', { showFooter: value })}
                label="Подвал"
                description="Подсказки по клавишам и состояние источника данных."
              />
            </div>
          </SettingsSection>

          <SettingsSection
            id="behavior"
            icon={SlidersHorizontal}
            title="Поведение"
            description="Клавиатура, поиск и защита от случайных действий."
          >
            <div className="toggle-group">
              <Toggle
                checked={draft.behavior.openInNewTab}
                onChange={(value) => patch('behavior', { openInNewTab: value })}
                label="Открывать сервисы в новой вкладке"
                description="Можно переопределить для каждой плитки отдельно."
              />
              <Toggle
                checked={draft.behavior.autoFocusSearch}
                onChange={(value) => patch('behavior', { autoFocusSearch: value })}
                label="Открывать поиск при загрузке"
                description="Поле поиска получит фокус сразу после открытия главной."
              />
              <Toggle
                checked={draft.behavior.hotkeys}
                onChange={(value) => patch('behavior', { hotkeys: value })}
                label="Горячие клавиши"
                description="«/» и Ctrl+K открывают поиск, Esc закрывает окна."
              />
              <Toggle
                checked={draft.behavior.searchDescriptions}
                onChange={(value) => patch('behavior', { searchDescriptions: value })}
                label="Искать по описаниям"
                description="Учитывать текст под названием сервиса."
              />
              <Toggle
                checked={draft.behavior.searchCategories}
                onChange={(value) => patch('behavior', { searchCategories: value })}
                label="Искать по категориям"
                description="Находить сервисы по названию их категории."
              />
              <Toggle
                checked={draft.behavior.confirmDelete}
                onChange={(value) => patch('behavior', { confirmDelete: value })}
                label="Подтверждать удаление сервисов"
                description="Удаление категорий всегда требует ввода названия."
              />
              <Toggle
                checked={draft.behavior.showHints}
                onChange={(value) => patch('behavior', { showHints: value })}
                label="Показывать подсказки"
                description="Клавиатурные сочетания в подвале и пустых состояниях."
              />
            </div>
          </SettingsSection>

          <SettingsSection
            id="status"
            icon={Activity}
            title="Мониторинг доступности"
            description="Сервер опрашивает адреса в фоне. Браузер не делает прямых запросов, поэтому CORS не мешает."
          >
            <Toggle
              checked={draft.status.enabled}
              onChange={(value) => patch('status', { enabled: value })}
              label="Проверять доступность"
              description={`Сейчас отмечено ${monitoredCount} сервис(ов). Проверка не блокирует интерфейс.`}
            />
            <div className="settings-grid two">
              <Slider
                label="Интервал проверки"
                min={30}
                max={600}
                step={10}
                value={draft.status.intervalSec}
                onChange={(value) => patch('status', { intervalSec: value })}
                format={(value) => `${value} с`}
                hint="Минимум 30 секунд. Сервер кэширует результаты."
              />
              <Slider
                label="Таймаут запроса"
                min={1000}
                max={10000}
                step={500}
                value={draft.status.timeoutMs}
                onChange={(value) => patch('status', { timeoutMs: value })}
                format={(value) => `${value / 1000} с`}
              />
            </div>
            <p className="settings-note">
              Проверка выполняется с сервера Orpheus Home. Коды 5xx и таймауты считаются недоступностью,
              редиректы — признаком живого сервиса. Для внешних сайтов без доступа из домашней сети статус
              может быть «не отвечает» — отключите проверку для такой плитки в её настройках.
            </p>
          </SettingsSection>

          <SettingsSection
            id="data"
            icon={Database}
            title="Данные и резервные копии"
            description="Конфигурация хранится на сервере в JSON. Экспорт и копии защищены паролем администратора."
          >
            <div className="data-actions">
              <Button
                variant="secondary"
                onClick={() => void exportConfig()}
                loading={busyAction === 'export'}
                leadingIcon={<Download size={16} />}
              >
                Экспорт JSON
              </Button>
              <Button
                variant="secondary"
                onClick={() => importRef.current?.click()}
                leadingIcon={<Upload size={16} />}
              >
                Импорт JSON
              </Button>
              <input
                ref={importRef}
                type="file"
                accept="application/json,.json"
                className="visually-hidden"
                onChange={(event) => void readImportFile(event)}
                aria-label="Файл импорта"
              />
              <Button
                variant="secondary"
                onClick={() => void createBackup()}
                loading={busyAction === 'backup'}
                leadingIcon={<Database size={16} />}
              >
                Создать копию
              </Button>
              <Button
                variant="ghost"
                onClick={() => void loadBackups()}
                loading={backupsLoading}
                leadingIcon={<RefreshCw size={16} />}
              >
                Обновить список
              </Button>
            </div>

            {importError ? (
              <div className="settings-error" role="alert">
                <strong>Импорт отклонён</strong>
                <ul>
                  {importError.map((error) => (
                    <li key={error}>{error}</li>
                  ))}
                </ul>
              </div>
            ) : null}

            <div className="backup-panel">
              <div className="backup-panel-head">
                <h3>Резервные копии</h3>
                <span className="backup-count">{backups?.length ?? 0}</span>
              </div>
              {!authenticated ? (
                <div className="locked-panel">
                  <KeyRound size={18} aria-hidden="true" />
                  <div>
                    <strong>Нужна сессия администратора</strong>
                    <span>Войдите, чтобы просматривать и создавать резервные копии.</span>
                  </div>
                  <Button variant="secondary" size="sm" onClick={auth.openAuth} leadingIcon={<LogIn size={14} />}>
                    Войти
                  </Button>
                </div>
              ) : backupsLoading && !backups ? (
                <div className="backup-empty">Загружаем копии…</div>
              ) : backupsError ? (
                <div className="settings-error" role="alert">
                  {backupsError}
                </div>
              ) : !backups || backups.length === 0 ? (
                <div className="backup-empty">
                  <FileJson size={18} aria-hidden="true" />
                  <span>Копий пока нет. Создайте первую перед крупными изменениями.</span>
                </div>
              ) : (
                <ul className="backup-list">
                  {backups.map((backup) => (
                    <li key={backup.name}>
                      <span className="backup-file">
                        <FileJson size={15} aria-hidden="true" />
                        <span>
                          <strong>{backup.name}</strong>
                          <small>
                            {formatStamp(backup.createdAt)} · {formatBytes(backup.size)}
                          </small>
                        </span>
                      </span>
                      <span className="backup-actions">
                        <IconButton size="sm" label="Скачать копию" onClick={() => void downloadBackup(backup)}>
                          <Download size={14} aria-hidden="true" />
                        </IconButton>
                        <IconButton size="sm" label="Восстановить из копии" onClick={() => setRestoreTarget(backup)}>
                          <RotateCcw size={14} aria-hidden="true" />
                        </IconButton>
                        <IconButton size="sm" tone="danger" label="Удалить копию" onClick={() => setRemoveTarget(backup)}>
                          <Trash2 size={14} aria-hidden="true" />
                        </IconButton>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <p className="settings-note">
              Перед восстановлением сервер автоматически создаёт копию текущего состояния. Резервные копии
              лежат в томе данных рядом с config.json и не отдаются без авторизации.
            </p>
          </SettingsSection>

          <SettingsSection
            id="account"
            icon={ShieldCheck}
            title="Аккаунт"
            description="Пароль администратора хранится только как scrypt-хэш. Сессии живут в памяти процесса."
          >
            {authenticated ? (
              <>
                <form className="form-stack password-form" onSubmit={changePassword}>
                  <div className="settings-grid two">
                    <Field label="Текущий пароль" htmlFor="current-password">
                      <TextInput
                        id="current-password"
                        type="password"
                        value={currentPassword}
                        onChange={(event) => setCurrentPassword(event.target.value)}
                        autoComplete="current-password"
                      />
                    </Field>
                    <Field label="Новый пароль" htmlFor="new-password" hint="Минимум 8 символов.">
                      <TextInput
                        id="new-password"
                        type="password"
                        value={newPassword}
                        onChange={(event) => setNewPassword(event.target.value)}
                        autoComplete="new-password"
                      />
                    </Field>
                  </div>
                  <div className="settings-grid two">
                    <Field label="Повторите новый пароль" htmlFor="confirm-password">
                      <TextInput
                        id="confirm-password"
                        type="password"
                        value={confirmPassword}
                        onChange={(event) => setConfirmPassword(event.target.value)}
                        autoComplete="new-password"
                      />
                    </Field>
                    <div className="field password-submit">
                      <span className="field-label">Смена пароля</span>
                      <Button
                        variant="primary"
                        type="submit"
                        loading={changingPassword}
                        leadingIcon={<KeyRound size={15} />}
                      >
                        Обновить пароль
                      </Button>
                    </div>
                  </div>
                  {passwordError ? (
                    <div className="form-error" role="alert">
                      {passwordError}
                    </div>
                  ) : null}
                  <p className="settings-note">
                    После смены пароля все остальные сессии завершаются, текущая остаётся активной.
                  </p>
                </form>
                <div className="account-actions">
                  <Button variant="ghost" onClick={() => void auth.logout()} leadingIcon={<LogOut size={15} />}>
                    Выйти из сессии
                  </Button>
                </div>
              </>
            ) : (
              <div className="locked-panel">
                <KeyRound size={18} aria-hidden="true" />
                <div>
                  <strong>{configured ? 'Сессия не активна' : 'Пароль ещё не задан'}</strong>
                  <span>
                    {configured
                      ? 'Войдите, чтобы менять настройки, каталог и резервные копии.'
                      : 'Задайте пароль администратора при первом запуске.'}
                  </span>
                </div>
                <Button variant="primary" size="sm" onClick={auth.openAuth} leadingIcon={<LogIn size={14} />}>
                  {configured ? 'Войти' : 'Настроить'}
                </Button>
              </div>
            )}
          </SettingsSection>
        </div>
      </div>

      <div className={cn('settings-savebar', dirty && 'is-dirty')}>
        <span className="settings-savebar-state">
          {dirty ? (
            <>
              <span className="live-dot" aria-hidden="true" />
              Есть несохранённые изменения
            </>
          ) : (
            <>
              <Check size={14} aria-hidden="true" />
              Все настройки сохранены
            </>
          )}
        </span>
        <div className="settings-savebar-actions">
          <Button variant="ghost" size="sm" onClick={discard} disabled={!dirty || savingSettings}>
            Сбросить
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={() => void saveSettings()}
            disabled={!dirty}
            loading={savingSettings}
            leadingIcon={<Save size={15} />}
          >
            Сохранить
          </Button>
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(pendingImport)}
        title="Импортировать конфигурацию?"
        description={
          pendingImport
            ? `Файл содержит ${pendingImport.categories.length} категори(й) и ${pendingImport.apps.length} сервис(ов). Текущий каталог будет заменён.`
            : undefined
        }
        confirmLabel="Импортировать"
        requireText="импорт"
        busy={busyAction === 'import'}
        onCancel={() => setPendingImport(null)}
        onConfirm={confirmImport}
      />

      <ConfirmDialog
        open={Boolean(restoreTarget)}
        title="Восстановить из копии?"
        description={
          restoreTarget
            ? `Текущая конфигурация будет заменена копией от ${formatStamp(restoreTarget.createdAt)}. Перед этим сервер создаст ещё одну копию.`
            : undefined
        }
        confirmLabel="Восстановить"
        requireText="восстановить"
        busy={busyAction === 'restore'}
        onCancel={() => setRestoreTarget(null)}
        onConfirm={restoreBackup}
      />

      <ConfirmDialog
        open={Boolean(removeTarget)}
        title="Удалить резервную копию?"
        description={removeTarget ? `Файл «${removeTarget.name}» будет удалён.` : undefined}
        confirmLabel="Удалить копию"
        requireText="удалить"
        busy={busyAction === 'remove-backup'}
        onCancel={() => setRemoveTarget(null)}
        onConfirm={removeBackup}
      />
    </div>
  )
}
