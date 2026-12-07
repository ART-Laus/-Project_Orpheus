import { useEffect, useMemo, useRef, useState, type ChangeEvent, type CSSProperties, type FormEvent } from 'react'
import { Image as ImageIcon, Search, Sparkles, Type, Upload, X } from 'lucide-react'
import { ICON_NAMES, type AppEntry, type Category, type IconName, type IconRef } from '../../../shared/types'
import { LIMITS, isValidIconName, normalizeHex, validateLinkUrl } from '../../../shared/validation'
import { cn, initials, safeHostname } from '../../lib/format'
import { AppGlyph, LucideGlyph } from '../icons/IconRenderer'
import { Button, IconButton } from '../ui/Button'
import { ColorField, Field, Segmented, Select, TextInput, Textarea, Toggle } from '../ui/Field'
import { Modal } from '../ui/Modal'

export interface AppFormValue {
  name: string
  description: string
  url: string
  categoryId: string
  icon: IconRef
  accent: string | null
  size: AppEntry['size']
  newTab: AppEntry['newTab']
  pinned: boolean
  checkStatus: boolean
  healthUrl: string
}

interface AppFormProps {
  open: boolean
  app: AppEntry | null
  categories: Category[]
  defaultCategoryId?: string
  onClose: () => void
  onSubmit: (value: AppFormValue) => Promise<boolean>
}

type IconMode = IconRef['kind']

const ACCENT_PRESETS = ['#66FF99', '#C4A0FF', '#58D6FF', '#FFD166', '#FF8FA3', '#8BE9FD', '#A7F3D0']

async function imageFileToDataUrl(file: File): Promise<string> {
  if (file.size > 4 * 1024 * 1024) throw new Error('Файл больше 4 МБ')
  const objectUrl = URL.createObjectURL(file)
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image()
      element.onload = () => resolve(element)
      element.onerror = () => reject(new Error('Не удалось прочитать изображение'))
      element.src = objectUrl
    })
    const size = 128
    const scale = Math.min(1, size / Math.max(image.width, image.height))
    const width = Math.max(1, Math.round(image.width * scale))
    const height = Math.max(1, Math.round(image.height * scale))
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Canvas недоступен')
    context.imageSmoothingEnabled = true
    context.imageSmoothingQuality = 'high'
    context.drawImage(image, 0, 0, width, height)
    const dataUrl = canvas.toDataURL('image/png')
    if (dataUrl.length > LIMITS.maxIconBytes * 1.4) {
      throw new Error('Изображение получилось слишком большим')
    }
    return dataUrl
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}

export function AppForm({ open, app, categories, defaultCategoryId, onClose, onSubmit }: AppFormProps) {
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [url, setUrl] = useState('')
  const [categoryId, setCategoryId] = useState('')
  const [icon, setIcon] = useState<IconRef>({ kind: 'lucide', name: 'Sparkles' })
  const [iconMode, setIconMode] = useState<IconMode>('lucide')
  const [iconQuery, setIconQuery] = useState('')
  const [letter, setLetter] = useState('')
  const [imageUrl, setImageUrl] = useState('')
  const [accent, setAccent] = useState<string | null>(null)
  const [size, setSize] = useState<AppEntry['size']>('standard')
  const [newTab, setNewTab] = useState<AppEntry['newTab']>('inherit')
  const [pinned, setPinned] = useState(false)
  const [checkStatus, setCheckStatus] = useState(false)
  const [healthUrl, setHealthUrl] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [uploadError, setUploadError] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    setErrors({})
    setBusy(false)
    setUploadError(null)
    setIconQuery('')
    setName(app?.name ?? '')
    setDescription(app?.description ?? '')
    setUrl(app?.url ?? '')
    setCategoryId(app?.categoryId ?? defaultCategoryId ?? categories[0]?.id ?? '')
    const nextIcon: IconRef = app?.icon ?? { kind: 'lucide', name: 'Sparkles' }
    setIcon(nextIcon)
    setIconMode(nextIcon.kind)
    setLetter(nextIcon.kind === 'letter' ? nextIcon.text : '')
    setImageUrl(nextIcon.kind === 'image' ? nextIcon.src : '')
    setAccent(app?.accent ?? null)
    setSize(app?.size ?? 'standard')
    setNewTab(app?.newTab ?? 'inherit')
    setPinned(app?.pinned ?? false)
    setCheckStatus(app?.checkStatus ?? false)
    setHealthUrl(app?.healthUrl ?? '')
  }, [app, categories, defaultCategoryId, open])

  const filteredIcons = useMemo(() => {
    const query = iconQuery.trim().toLocaleLowerCase('en')
    if (!query) return ICON_NAMES
    return ICON_NAMES.filter((icon) => icon.toLocaleLowerCase('en').includes(query))
  }, [iconQuery])

  const previewIcon: IconRef =
    iconMode === 'image' && imageUrl.trim()
      ? { kind: 'image', src: imageUrl.trim() }
      : iconMode === 'letter'
        ? { kind: 'letter', text: (letter || initials(name || '?')).slice(0, 2).toUpperCase() }
        : icon

  const setMode = (mode: IconMode) => {
    setIconMode(mode)
    setUploadError(null)
    if (mode === 'lucide') {
      setIcon(isValidIconName(iconQuery) ? { kind: 'lucide', name: iconQuery as IconName } : icon.kind === 'lucide' ? icon : { kind: 'lucide', name: 'Sparkles' })
    } else if (mode === 'image') {
      setImageUrl(icon.kind === 'image' ? icon.src : '')
    } else {
      setLetter(icon.kind === 'letter' ? icon.text : initials(name || '?').slice(0, 2))
    }
  }

  const handleFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setUploadError(null)
    try {
      const dataUrl = await imageFileToDataUrl(file)
      setImageUrl(dataUrl)
    } catch (caught) {
      setUploadError(caught instanceof Error ? caught.message : 'Не удалось загрузить изображение')
    }
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const nextErrors: Record<string, string> = {}
    const trimmedName = name.trim()
    if (!trimmedName) nextErrors.name = 'Укажите название'
    else if (trimmedName.length > LIMITS.maxName) nextErrors.name = `Не длиннее ${LIMITS.maxName} символов`
    if (description.trim().length > LIMITS.maxDescription) {
      nextErrors.description = `Не длиннее ${LIMITS.maxDescription} символов`
    }
    const urlError = validateLinkUrl(url, { required: true, allowRelative: true })
    if (urlError) nextErrors.url = urlError
    if (!categoryId || !categories.some((category) => category.id === categoryId)) {
      nextErrors.categoryId = 'Выберите категорию'
    }
    if (checkStatus && healthUrl.trim()) {
      const healthError = validateLinkUrl(healthUrl, { required: false, allowRelative: true })
      if (healthError) nextErrors.healthUrl = healthError
    }
    if (iconMode === 'image' && !imageUrl.trim()) nextErrors.icon = 'Загрузите изображение или укажите ссылку'
    if (iconMode === 'image' && imageUrl.trim() && !imageUrl.startsWith('data:image/')) {
      const iconUrlError = validateLinkUrl(imageUrl, { required: true, allowRelative: false })
      if (iconUrlError) nextErrors.icon = iconUrlError
    }
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors)
      return
    }

    const resolvedIcon: IconRef =
      iconMode === 'image'
        ? { kind: 'image', src: imageUrl.trim() }
        : iconMode === 'letter'
          ? { kind: 'letter', text: (letter || initials(trimmedName)).slice(0, 2).toUpperCase() }
          : icon.kind === 'lucide'
            ? icon
            : { kind: 'lucide', name: 'Sparkles' }

    setBusy(true)
    setErrors({})
    try {
      const saved = await onSubmit({
        name: trimmedName,
        description: description.trim(),
        url: url.trim(),
        categoryId,
        icon: resolvedIcon,
        accent: accent ? normalizeHex(accent) : null,
        size,
        newTab,
        pinned,
        checkStatus,
        healthUrl: healthUrl.trim(),
      })
      if (saved) onClose()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      busy={busy}
      size="lg"
      title={app ? 'Изменить сервис' : 'Новый сервис'}
      description={
        app
          ? 'Обновите адрес, иконку или параметры плитки.'
          : 'Добавьте ссылку на сервис. Плитка сразу появится в выбранной категории.'
      }
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Отмена
          </Button>
          <Button variant="primary" type="submit" form="app-form" loading={busy}>
            {app ? 'Сохранить' : 'Добавить сервис'}
          </Button>
        </>
      }
    >
      <form id="app-form" className="form-stack" onSubmit={submit} noValidate>
        <div className="form-grid two">
          <Field label="Название" htmlFor="app-name" error={errors.name}>
            <TextInput
              id="app-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Navidrome"
              maxLength={LIMITS.maxName}
              data-autofocus
              invalid={Boolean(errors.name)}
            />
          </Field>
          <Field
            label="Категория"
            htmlFor="app-category"
            error={errors.categoryId}
            hint={categories.length === 0 ? 'Сначала создайте категорию' : undefined}
          >
            <Select
              id="app-category"
              value={categoryId}
              onChange={(event) => setCategoryId(event.target.value)}
              invalid={Boolean(errors.categoryId)}
              disabled={categories.length === 0}
            >
              {categories.length === 0 ? <option value="">Нет категорий</option> : null}
              {categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        <Field
          label="URL"
          htmlFor="app-url"
          error={errors.url}
          hint={
            url.trim() && !errors.url ? `Откроется: ${safeHostname(url.trim())}` : 'http(s) или путь от корня, например /music/navidrome/'
          }
        >
          <TextInput
            id="app-url"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            placeholder="/music/navidrome/"
            inputMode="url"
            spellCheck={false}
            invalid={Boolean(errors.url)}
          />
        </Field>

        <Field label="Описание" htmlFor="app-description" optional error={errors.description}>
          <Textarea
            id="app-description"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="Короткая подпись под названием"
            rows={2}
            maxLength={LIMITS.maxDescription}
            invalid={Boolean(errors.description)}
          />
        </Field>

        <div className="field">
          <div className="field-label">
            <span>Иконка</span>
            <div className="icon-preview">
              <span className="app-icon icon-preview-tile" style={{ '--tile-accent': accent ?? 'var(--accent)' } as CSSProperties}>
                <AppGlyph icon={previewIcon} name={name || '?'} size={23} />
              </span>
            </div>
          </div>
          <div className="icon-mode-tabs" role="tablist" aria-label="Тип иконки">
            <button
              type="button"
              role="tab"
              aria-selected={iconMode === 'lucide'}
              className={cn('icon-mode-tab', iconMode === 'lucide' && 'is-active')}
              onClick={() => setMode('lucide')}
            >
              <Sparkles size={14} aria-hidden="true" /> Символ
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={iconMode === 'letter'}
              className={cn('icon-mode-tab', iconMode === 'letter' && 'is-active')}
              onClick={() => setMode('letter')}
            >
              <Type size={14} aria-hidden="true" /> Буквы
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={iconMode === 'image'}
              className={cn('icon-mode-tab', iconMode === 'image' && 'is-active')}
              onClick={() => setMode('image')}
            >
              <ImageIcon size={14} aria-hidden="true" /> Картинка
            </button>
          </div>

          {iconMode === 'lucide' ? (
            <div className="icon-browser">
              <div className="icon-search">
                <Search size={14} aria-hidden="true" />
                <input
                  value={iconQuery}
                  onChange={(event) => {
                    setIconQuery(event.target.value)
                    if (isValidIconName(event.target.value)) {
                      setIcon({ kind: 'lucide', name: event.target.value })
                    }
                  }}
                  placeholder="Найти символ"
                  aria-label="Поиск иконки"
                  spellCheck={false}
                />
              </div>
              <div className="icon-grid" role="listbox" aria-label="Символы">
                {filteredIcons.map((iconName) => (
                  <button
                    key={iconName}
                    type="button"
                    role="option"
                    aria-selected={icon.kind === 'lucide' && icon.name === iconName}
                    className={cn(
                      'icon-option',
                      icon.kind === 'lucide' && icon.name === iconName && 'is-active',
                    )}
                    onClick={() => {
                      setIcon({ kind: 'lucide', name: iconName })
                      setIconQuery(iconName)
                    }}
                    title={iconName}
                  >
                    <LucideGlyph name={iconName} size={18} />
                  </button>
                ))}
                {filteredIcons.length === 0 ? (
                  <div className="icon-grid-empty">Символ не найден</div>
                ) : null}
              </div>
            </div>
          ) : null}

          {iconMode === 'letter' ? (
            <Field label="1–2 символа" htmlFor="app-letter" error={errors.icon}>
              <TextInput
                id="app-letter"
                value={letter}
                onChange={(event) => setLetter(Array.from(event.target.value).slice(0, 2).join('').toUpperCase())}
                placeholder="NH"
                maxLength={2}
                className="letter-input"
              />
            </Field>
          ) : null}

          {iconMode === 'image' ? (
            <div className="image-icon-fields">
              <div className="image-drop">
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
                  className="visually-hidden"
                  onChange={(event) => void handleFile(event)}
                  id="app-icon-file"
                />
                <button type="button" className="image-drop-button" onClick={() => fileRef.current?.click()}>
                  <Upload size={16} aria-hidden="true" />
                  Загрузить файл
                </button>
                <span className="image-drop-hint">PNG, JPEG, WebP, GIF или SVG · до 4 МБ, сожмём до 128 px</span>
              </div>
              <Field label="Или ссылка на изображение" htmlFor="app-icon-url" optional error={errors.icon} hint={uploadError ?? undefined}>
                <div className="image-url-row">
                  <TextInput
                    id="app-icon-url"
                    value={imageUrl.startsWith('data:') ? '' : imageUrl}
                    onChange={(event) => setImageUrl(event.target.value)}
                    placeholder="https://example.com/icon.png"
                    inputMode="url"
                    spellCheck={false}
                  />
                  {imageUrl ? (
                    <IconButton label="Очистить изображение" onClick={() => setImageUrl('')}>
                      <X size={15} aria-hidden="true" />
                    </IconButton>
                  ) : null}
                </div>
              </Field>
              {imageUrl ? (
                <div className="image-preview-row">
                  <img src={imageUrl} alt="Предпросмотр иконки" className="image-preview" />
                  <span>{imageUrl.startsWith('data:') ? 'Загруженный файл' : imageUrl}</span>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>

        <ColorField
          label="Акцентный цвет"
          value={accent}
          onChange={setAccent}
          presets={ACCENT_PRESETS}
          hint="Пустое значение наследует цвет категории."
        />

        <div className="form-grid two">
          <Segmented
            ariaLabel="Размер плитки"
            label="Размер плитки"
            value={size}
            onChange={setSize}
            options={[
              { value: 'compact', label: 'Компактная' },
              { value: 'standard', label: 'Обычная' },
              { value: 'wide', label: 'Широкая' },
            ]}
          />
          <Field label="Открытие ссылки" htmlFor="app-newtab">
            <Select id="app-newtab" value={newTab} onChange={(event) => setNewTab(event.target.value as AppEntry['newTab'])}>
              <option value="inherit">Как в настройках</option>
              <option value="new">В новой вкладке</option>
              <option value="same">В текущей вкладке</option>
            </Select>
          </Field>
        </div>

        <div className="toggle-group">
          <Toggle
            checked={pinned}
            onChange={setPinned}
            label="В избранном"
            description="Показывать плитку в отдельном блоке сверху."
          />
          <Toggle
            checked={checkStatus}
            onChange={setCheckStatus}
            label="Проверять доступность"
            description="Сервер будет периодически опрашивать адрес. Не влияет на открытие ссылки."
          />
          {checkStatus ? (
            <Field
              label="URL для проверки"
              htmlFor="app-health-url"
              optional
              error={errors.healthUrl}
              hint="По умолчанию проверяется основной URL. Укажите отдельный адрес, если сервис отвечает иначе."
            >
              <TextInput
                id="app-health-url"
                value={healthUrl}
                onChange={(event) => setHealthUrl(event.target.value)}
                placeholder="/api/health"
                inputMode="url"
                spellCheck={false}
                invalid={Boolean(errors.healthUrl)}
              />
            </Field>
          ) : null}
        </div>
      </form>
    </Modal>
  )
}
