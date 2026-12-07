import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Search } from 'lucide-react'
import { ICON_NAMES, type Category, type IconName } from '../../../shared/types'
import { LIMITS, normalizeHex } from '../../../shared/validation'
import { cn } from '../../lib/format'
import { LucideGlyph } from '../icons/IconRenderer'
import { Button } from '../ui/Button'
import { ColorField, Field, TextInput } from '../ui/Field'
import { Modal } from '../ui/Modal'

export interface CategoryFormValue {
  name: string
  icon: IconName | null
  accent: string | null
}

interface CategoryFormProps {
  open: boolean
  category: Category | null
  onClose: () => void
  onSubmit: (value: CategoryFormValue) => Promise<boolean>
}

const ACCENT_PRESETS = ['#66FF99', '#C4A0FF', '#58D6FF', '#FFD166', '#FF8FA3', '#8BE9FD', '#A7F3D0']

export function CategoryForm({ open, category, onClose, onSubmit }: CategoryFormProps) {
  const [name, setName] = useState('')
  const [icon, setIcon] = useState<IconName | null>(null)
  const [accent, setAccent] = useState<string | null>(null)
  const [iconQuery, setIconQuery] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) return
    setName(category?.name ?? '')
    setIcon(category?.icon ?? null)
    setAccent(category?.accent ?? null)
    setIconQuery('')
    setError(null)
    setBusy(false)
  }, [category, open])

  const filteredIcons = useMemo(() => {
    const query = iconQuery.trim().toLocaleLowerCase('en')
    if (!query) return ICON_NAMES
    return ICON_NAMES.filter((iconName) => iconName.toLocaleLowerCase('en').includes(query))
  }, [iconQuery])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const trimmed = name.trim()
    if (!trimmed) {
      setError('Укажите название категории')
      return
    }
    if (trimmed.length > LIMITS.maxCategoryName) {
      setError(`Не длиннее ${LIMITS.maxCategoryName} символов`)
      return
    }
    setBusy(true)
    setError(null)
    try {
      const saved = await onSubmit({
        name: trimmed,
        icon,
        accent: accent ? normalizeHex(accent) : null,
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
      size="md"
      title={category ? 'Изменить категорию' : 'Новая категория'}
      description="Категории задают порядок групп на главной странице."
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Отмена
          </Button>
          <Button variant="primary" type="submit" form="category-form" loading={busy}>
            {category ? 'Сохранить' : 'Создать категорию'}
          </Button>
        </>
      }
    >
      <form id="category-form" className="form-stack" onSubmit={submit} noValidate>
        <Field label="Название" htmlFor="category-name" error={error ?? undefined}>
          <TextInput
            id="category-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Музыка"
            maxLength={LIMITS.maxCategoryName}
            data-autofocus
            invalid={Boolean(error)}
          />
        </Field>

        <div className="field">
          <div className="field-label">
            <span>Иконка</span>
            <span className="field-optional">необязательно</span>
          </div>
          <div className="category-icon-picker">
            <button
              type="button"
              className={cn('category-icon-choice', icon === null && 'is-active')}
              onClick={() => setIcon(null)}
              title="Без иконки"
            >
              <span className="icon-none-mark">—</span>
            </button>
            <div className="icon-grid category-icon-grid" role="listbox" aria-label="Иконки категорий">
              {filteredIcons.map((iconName) => (
                <button
                  key={iconName}
                  type="button"
                  role="option"
                  aria-selected={icon === iconName}
                  className={cn('icon-option', icon === iconName && 'is-active')}
                  onClick={() => setIcon(iconName)}
                  title={iconName}
                >
                  <LucideGlyph name={iconName} size={18} />
                </button>
              ))}
            </div>
          </div>
          <div className="icon-search">
            <Search size={14} aria-hidden="true" />
            <input
              value={iconQuery}
              onChange={(event) => setIconQuery(event.target.value)}
              placeholder="Найти символ"
              aria-label="Поиск иконки категории"
              spellCheck={false}
            />
          </div>
        </div>

        <ColorField
          label="Акцентный цвет"
          value={accent}
          onChange={setAccent}
          presets={ACCENT_PRESETS}
          hint="Используется для иконки категории и плиток без своего цвета."
        />
      </form>
    </Modal>
  )
}
