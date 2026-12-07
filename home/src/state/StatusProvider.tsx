import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { StatusResponse } from '../../shared/types'
import { ApiRequestError, api } from '../lib/api'
import { useAuth } from './auth-context'
import { useConfig } from './config-context'

interface StatusContextValue {
  status: StatusResponse | null
  loading: boolean
  error: string | null
  refresh: () => Promise<void>
}

const StatusContext = createContext<StatusContextValue | null>(null)

export function StatusProvider({ children }: { children: ReactNode }) {
  const { config } = useConfig()
  const auth = useAuth()
  const [status, setStatus] = useState<StatusResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const revision = config?.revision ?? null
  const enabled = config?.settings.status.enabled ?? false

  const signature = useMemo(() => {
    if (!config) return ''
    return JSON.stringify({
      apps: config.apps.filter((app) => app.checkStatus).map((app) => [app.id, app.url, app.healthUrl]),
      interval: config.settings.status.intervalSec,
      enabled,
    })
  }, [config, enabled])

  const load = useCallback(async (force = false) => {
    setLoading(true)
    try {
      let next: StatusResponse
      try {
        next = force ? await api.refreshStatus() : await api.status()
      } catch (caught) {
        if (caught instanceof ApiRequestError && caught.status === 401) {
          const authenticated = await auth.ensureAuth()
          if (!authenticated) throw caught
          next = await api.refreshStatus()
        } else {
          throw caught
        }
      }
      setStatus(next)
      setError(null)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Не удалось получить статусы')
    } finally {
      setLoading(false)
    }
  }, [auth])

  useEffect(() => {
    if (!config) return
    let cancelled = false
    setStatus(null)
    if (!enabled) {
      setLoading(false)
      setError(null)
      return
    }

    const run = async () => {
      if (cancelled) return
      try {
        const next = await api.status()
        if (!cancelled) {
          setStatus(next)
          setError(null)
        }
      } catch (caught) {
        if (!cancelled) setError(caught instanceof Error ? caught.message : 'Статусы недоступны')
      }
    }

    void run()
    const intervalMs = Math.max(30, config.settings.status.intervalSec) * 1000
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void run()
    }, intervalMs)

    const onVisible = () => {
      if (document.visibilityState === 'visible') void run()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      cancelled = true
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
    // signature covers every input that requires a fresh check
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, enabled, revision])

  const refresh = useCallback(async () => {
    await load(true)
  }, [load])

  const value = useMemo<StatusContextValue>(
    () => ({ status, loading, error, refresh }),
    [status, loading, error, refresh],
  )

  return <StatusContext.Provider value={value}>{children}</StatusContext.Provider>
}

export function useStatus(): StatusContextValue {
  const context = useContext(StatusContext)
  if (!context) throw new Error('useStatus must be used within StatusProvider')
  return context
}
