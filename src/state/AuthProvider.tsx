import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { api } from '../lib/api'
import { AuthContext, type AuthContextValue } from './auth-context'
import { AuthModal } from '../components/auth/AuthModal'
import { useToast } from './ToastProvider'
import type { AuthStatus } from '../../shared/types'

export function AuthProvider({ children }: { children: ReactNode }) {
  const toast = useToast()
  const [status, setStatus] = useState<AuthStatus | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [modalOpen, setModalOpen] = useState(false)
  const statusRef = useRef<AuthStatus | null>(null)
  const pending = useRef<Array<(value: boolean) => void>>([])

  const applyStatus = useCallback((next: AuthStatus | null) => {
    statusRef.current = next
    setStatus(next)
  }, [])

  const refresh = useCallback(async (): Promise<AuthStatus | null> => {
    setLoading(true)
    try {
      const next = await api.authStatus()
      applyStatus(next)
      setError(null)
      return next
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : 'Не удалось связаться с сервером'
      setError(message)
      return null
    } finally {
      setLoading(false)
    }
  }, [applyStatus])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const settle = useCallback((value: boolean) => {
    const resolvers = pending.current
    pending.current = []
    for (const resolve of resolvers) resolve(value)
    setModalOpen(false)
  }, [])

  const ensureAuth = useCallback(async (): Promise<boolean> => {
    let current = statusRef.current
    if (!current) current = await refresh()
    if (current?.authenticated) return true
    return new Promise<boolean>((resolve) => {
      pending.current.push(resolve)
      setModalOpen(true)
    })
  }, [refresh])

  const openAuth = useCallback(() => {
    setModalOpen(true)
  }, [])

  const cancelAuth = useCallback(() => {
    settle(false)
  }, [settle])

  const login = useCallback(
    async (password: string) => {
      const next = await api.login(password)
      applyStatus(next)
      setError(null)
      settle(true)
      toast.push('success', 'Вы вошли как администратор')
    },
    [applyStatus, settle, toast],
  )

  const setup = useCallback(
    async (password: string) => {
      const next = await api.setup(password)
      applyStatus(next)
      setError(null)
      settle(true)
      toast.push('success', 'Администратор настроен')
    },
    [applyStatus, settle, toast],
  )

  const logout = useCallback(async () => {
    await api.logout()
    applyStatus({ configured: true, authenticated: false })
    toast.push('info', 'Сессия администратора завершена')
  }, [applyStatus, toast])

  const changePassword = useCallback(
    async (currentPassword: string, newPassword: string) => {
      await api.changePassword(currentPassword, newPassword)
      applyStatus({ configured: true, authenticated: true })
      toast.push('success', 'Пароль обновлён, остальные сессии завершены')
    },
    [applyStatus, toast],
  )

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      loading,
      error,
      refresh,
      login,
      setup,
      logout,
      changePassword,
      ensureAuth,
      openAuth,
      cancelAuth,
    }),
    [status, loading, error, refresh, login, setup, logout, changePassword, ensureAuth, openAuth, cancelAuth],
  )

  return (
    <AuthContext.Provider value={value}>
      {children}
      <AuthModal open={modalOpen} onClose={cancelAuth} />
    </AuthContext.Provider>
  )
}
