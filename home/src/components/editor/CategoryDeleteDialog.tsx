import { useEffect, useState } from 'react'
import type { Category } from '../../../shared/types'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { Field, Select } from '../ui/Field'
import { cn } from '../../lib/format'

interface CategoryDeleteDialogProps {
  open: boolean
  category: Category | null
  categories: Category[]
  appCount: number
  busy?: boolean
  onCancel: () => void
  onConfirm: (moveAppsToId: string | null) => void | Promise<void>
}

export function CategoryDeleteDialog({
  open,
  category,
  categories,
  appCount,
  busy = false,
  onCancel,
  onConfirm,
}: CategoryDeleteDialogProps) {
  const otherCategories = categories.filter((item) => item.id !== category?.id)
  const [mode, setMode] = useState<'move' | 'delete'>('move')
  const [target, setTarget] = useState('')

  useEffect(() => {
    if (!open) return
    setTarget(otherCategories[0]?.id ?? '')
    setMode(otherCategories.length > 0 ? 'move' : 'delete')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, category?.id])

  if (!category) return null

  return (
    <ConfirmDialog
      open={open}
      onCancel={onCancel}
      busy={busy}
      title="Удалить категорию?"
      description={
        appCount > 0
          ? `В категории «${category.name}» ${appCount} сервис(ов). Решите, что сделать с ними.`
          : `Категория «${category.name}» пуста и будет удалена.`
      }
      confirmLabel="Удалить категорию"
      requireText={category.name}
      onConfirm={() => onConfirm(mode === 'move' && target ? target : null)}
    >
      {appCount > 0 ? (
        <div className="delete-options">
          <label className={cn('delete-option', mode === 'move' && 'is-active')}>
            <input
              type="radio"
              name="category-delete-mode"
              checked={mode === 'move'}
              onChange={() => setMode('move')}
              disabled={otherCategories.length === 0}
            />
            <span>
              <strong>Переместить сервисы</strong>
              <small>Плитки переедут в другую категорию.</small>
            </span>
          </label>
          {mode === 'move' && otherCategories.length > 0 ? (
            <Field label="Куда переместить" htmlFor="category-delete-target">
              <Select id="category-delete-target" value={target} onChange={(event) => setTarget(event.target.value)}>
                {otherCategories.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </Select>
            </Field>
          ) : null}
          <label className={cn('delete-option', mode === 'delete' && 'is-active')}>
            <input
              type="radio"
              name="category-delete-mode"
              checked={mode === 'delete'}
              onChange={() => setMode('delete')}
            />
            <span>
              <strong>Удалить сервисы вместе с категорией</strong>
              <small>Это действие нельзя отменить без резервной копии.</small>
            </span>
          </label>
        </div>
      ) : null}
    </ConfirmDialog>
  )
}
