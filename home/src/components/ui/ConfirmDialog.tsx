import { useEffect, useState, type ReactNode } from 'react'
import { AlertTriangle } from 'lucide-react'
import { Button } from '../ui/Button'
import { Field, TextInput } from '../ui/Field'
import { Modal } from '../ui/Modal'

interface ConfirmDialogProps {
  open: boolean
  title: ReactNode
  description?: ReactNode
  confirmLabel?: string
  cancelLabel?: string
  tone?: 'danger' | 'primary'
  requireText?: string
  busy?: boolean
  onCancel: () => void
  onConfirm: () => void | Promise<void>
  children?: ReactNode
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = 'Подтвердить',
  cancelLabel = 'Отмена',
  tone = 'danger',
  requireText,
  busy = false,
  onCancel,
  onConfirm,
  children,
}: ConfirmDialogProps) {
  const [typed, setTyped] = useState('')

  useEffect(() => {
    if (open) setTyped('')
  }, [open])

  const matches = !requireText || typed.trim() === requireText

  return (
    <Modal
      open={open}
      onClose={onCancel}
      busy={busy}
      size="sm"
      title={
        <span className="confirm-title">
          <AlertTriangle size={18} aria-hidden="true" />
          {title}
        </span>
      }
      description={description}
      footer={
        <>
          <Button variant="ghost" onClick={onCancel} disabled={busy}>
            {cancelLabel}
          </Button>
          <Button
            variant={tone === 'danger' ? 'danger' : 'primary'}
            onClick={() => void onConfirm()}
            loading={busy}
            disabled={!matches}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="form-stack">
        {children}
        {requireText ? (
          <Field label={`Введите «${requireText}» для подтверждения`} htmlFor="confirm-typed">
            <TextInput
              id="confirm-typed"
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
              autoComplete="off"
              data-autofocus
              placeholder={requireText}
            />
          </Field>
        ) : null}
      </div>
    </Modal>
  )
}
