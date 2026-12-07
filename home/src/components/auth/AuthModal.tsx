import { useEffect, useState, type FormEvent } from 'react'
import { Eye, EyeOff, KeyRound, LoaderCircle, LockKeyhole } from 'lucide-react'
import { ApiRequestError } from '../../lib/api'
import { useAuth } from '../../state/auth-context'
import { Button } from '../ui/Button'
import { Field, TextInput } from '../ui/Field'
import { Modal } from '../ui/Modal'
import { Logo } from '../brand/Logo'

interface AuthModalProps {
  open: boolean
  onClose: () => void
}

export function AuthModal({ open, onClose }: AuthModalProps) {
  const auth = useAuth()
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [show, setShow] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const configured = auth.status?.configured ?? false
  const setupMode = !configured

  useEffect(() => {
    if (open) {
      setPassword('')
      setConfirm('')
      setShow(false)
      setError(null)
      setBusy(false)
    }
  }, [open])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    if (password.length < 8) {
      setError('Пароль должен содержать минимум 8 символов')
      return
    }
    if (setupMode && password !== confirm) {
      setError('Пароли не совпадают')
      return
    }
    setBusy(true)
    try {
      if (setupMode) await auth.setup(password)
      else await auth.login(password)
    } catch (caught) {
      setError(caught instanceof ApiRequestError ? caught.message : 'Не удалось выполнить запрос')
    } finally {
      setBusy(false)
    }
  }

  const retryStatus = async () => {
    setError(null)
    const status = await auth.refresh()
    if (!status) setError('Сервер конфигурации недоступен')
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="sm"
      busy={busy}
      title={
        <span className="auth-title">
          <Logo size={26} />
          {setupMode ? 'Первый запуск' : 'Вход в Orpheus'}
        </span>
      }
      description={
        setupMode
          ? 'Задайте пароль администратора. Он будет храниться на сервере только в виде scrypt-хэша.'
          : 'Управление приложениями и настройками защищено паролем администратора.'
      }
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Отмена
          </Button>
          {auth.status === null ? (
            <Button variant="primary" onClick={retryStatus} loading={busy}>
              Повторить
            </Button>
          ) : (
            <Button
              variant="primary"
              type="submit"
              form="orpheus-auth-form"
              loading={busy}
              leadingIcon={setupMode ? <KeyRound size={16} /> : <LockKeyhole size={16} />}
            >
              {setupMode ? 'Задать пароль' : 'Войти'}
            </Button>
          )}
        </>
      }
    >
      {auth.status === null ? (
        <div className="auth-loading">
          {auth.error ? <p className="form-error">{auth.error}</p> : <LoaderCircle className="spin" size={20} />}
          <p className="muted-text">Проверяем состояние администратора на сервере…</p>
        </div>
      ) : (
        <form id="orpheus-auth-form" className="form-stack" onSubmit={submit}>
          <Field label={setupMode ? 'Новый пароль' : 'Пароль'} htmlFor="auth-password">
            <div className="password-input">
              <TextInput
                id="auth-password"
                type={show ? 'text' : 'password'}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete={setupMode ? 'new-password' : 'current-password'}
                data-autofocus
                invalid={Boolean(error)}
                placeholder={setupMode ? 'Минимум 8 символов' : '••••••••'}
              />
              <button
                type="button"
                className="password-toggle"
                onClick={() => setShow((value) => !value)}
                aria-label={show ? 'Скрыть пароль' : 'Показать пароль'}
              >
                {show ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </Field>
          {setupMode ? (
            <Field label="Повторите пароль" htmlFor="auth-confirm">
              <TextInput
                id="auth-confirm"
                type={show ? 'text' : 'password'}
                value={confirm}
                onChange={(event) => setConfirm(event.target.value)}
                autoComplete="new-password"
                invalid={Boolean(error)}
                placeholder="Ещё раз"
              />
            </Field>
          ) : null}
          {error ? <div className="form-error" role="alert">{error}</div> : null}
          {setupMode ? (
            <p className="form-note">
              Пароль можно сменить позже в настройках. Сессия действует 7 дней.
            </p>
          ) : null}
        </form>
      )}
    </Modal>
  )
}
