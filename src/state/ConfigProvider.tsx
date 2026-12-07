import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Config } from '../../shared/types'
import { ApiRequestError, api } from '../lib/api'
import { loadCachedConfig, saveCachedConfig } from '../lib/cache'
import { useAuth } from './auth-context'
import { ConfigContext, type ConfigContextValue } from './config-context'
import { useToast } from './ToastProvider'
import { Modal } from '../components/ui/Modal'
import { Button } from '../components/ui/Button'

interface ConflictState {
  serverRevision: number
}

export function ConfigProvider({ children }: { children: ReactNode }) {
  const auth = useAuth()
  const toast = useToast()
  const cached = useRef<Config | null>(loadCachedConfig())
  const [config, setConfigState] = useState<Config | null>(cached.current)
  const [loading, setLoading] = useState(true)
  const [source, setSource] = useState<'server' | 'cache' | null>(cached.current ? 'cache' : null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [conflict, setConflict] = useState<ConflictState | null>(null)
  const [resolving, setResolving] = useState(false)

  const configRef = useRef<Config | null>(cached.current)
  const serverRevision = useRef(cached.current?.revision ?? 0)
  const saveChain = useRef<Promise<unknown>>(Promise.resolve())
  const pendingSaves = useRef(0)
  const mutationSeq = useRef(0)
  const conflictRef = useRef(false)
  const retrySaveRef = useRef<() => Promise<void>>(async () => undefined)

  const adoptConfig = useCallback((next: Config) => {
    configRef.current = next
    serverRevision.current = next.revision
    setConfigState(next)
    saveCachedConfig(next)
    setSource('server')
    setError(null)
    setDirty(false)
    setSaveError(null)
    conflictRef.current = false
  }, [])

  const refresh = useCallback(async () => {
    try {
      const result = await api.getConfig()
      adoptConfig(result.config)
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : 'Сервер недоступен'
      setError(message)
      if (configRef.current) {
        setSource('cache')
      }
    } finally {
      setLoading(false)
    }
  }, [adoptConfig])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const performSave = useCallback(async (): Promise<Config | null> => {
    if (conflictRef.current) return null
    const current = configRef.current
    if (!current) return null
    const seq = mutationSeq.current
    try {
      let result
      try {
        result = await api.saveConfig(current, serverRevision.current, false)
      } catch (caught) {
        if (caught instanceof ApiRequestError && caught.status === 401) {
          const authenticated = await auth.ensureAuth()
          if (!authenticated) throw caught
          result = await api.saveConfig(configRef.current ?? current, serverRevision.current, false)
        } else {
          throw caught
        }
      }

      serverRevision.current = result.config.revision
      const latest = configRef.current
      if (latest) {
        const patched: Config = {
          ...latest,
          revision: result.config.revision,
          updatedAt: result.config.updatedAt,
        }
        configRef.current = patched
        setConfigState(patched)
        saveCachedConfig(patched)
      }
      if (seq === mutationSeq.current) setDirty(false)
      setSaveError(null)
      return result.config
    } catch (caught) {
      if (caught instanceof ApiRequestError && caught.code === 'REVISION_CONFLICT') {
        conflictRef.current = true
        setConflict({ serverRevision: caught.currentRevision ?? serverRevision.current })
        setSaveError('Конфигурация изменена в другой сессии')
        return null
      }
      const message =
        caught instanceof ApiRequestError
          ? caught.message
          : caught instanceof Error
            ? caught.message
            : 'Не удалось сохранить изменения'
      setSaveError(message)
      toast.push('error', 'Изменения не сохранены', {
        label: 'Повторить',
        onClick: () => {
          void retrySaveRef.current()
        },
      })
      return null
    }
  }, [auth, toast])

  const queueSave = useCallback(async (): Promise<Config | null> => {
    pendingSaves.current += 1
    setSaving(true)
    const run = saveChain.current.then(() => performSave())
    saveChain.current = run.catch(() => undefined)
    try {
      return await run
    } finally {
      pendingSaves.current -= 1
      if (pendingSaves.current === 0) setSaving(false)
    }
  }, [performSave])

  const retrySave = useCallback(async () => {
    if (conflictRef.current) return
    setSaveError(null)
    await queueSave()
  }, [queueSave])

  retrySaveRef.current = retrySave

  const mutate = useCallback(
    async (mutator: (current: Config) => Config, options?: { successMessage?: string }): Promise<Config | null> => {
      const current = configRef.current
      if (!current) return null
      const next = mutator(current)
      if (next === current) return current
      configRef.current = next
      mutationSeq.current += 1
      setConfigState(next)
      saveCachedConfig(next)
      setDirty(true)
      const saved = await queueSave()
      if (saved && options?.successMessage) toast.push('success', options.successMessage)
      return saved
    },
    [queueSave, toast],
  )

  const replaceConfig = useCallback(
    async (next: Config, force = false): Promise<Config> => {
      await saveChain.current.catch(() => undefined)
      const result = await api.saveConfig(next, serverRevision.current, force)
      adoptConfig(result.config)
      return result.config
    },
    [adoptConfig],
  )

  const resolveConflict = useCallback(
    async (mode: 'reload' | 'overwrite') => {
      if (!conflict) return
      setResolving(true)
      try {
        if (mode === 'reload') {
          const result = await api.getConfig()
          adoptConfig(result.config)
          setConflict(null)
          toast.push('info', 'Загружена серверная версия конфигурации')
          return
        }
        const latest = configRef.current
        if (!latest) return
        const result = await api.saveConfig(latest, conflict.serverRevision, true)
        adoptConfig(result.config)
        setConflict(null)
        toast.push('success', 'Ваша версия конфигурации сохранена')
      } catch (caught) {
        toast.push('error', caught instanceof Error ? caught.message : 'Не удалось разрешить конфликт')
      } finally {
        setResolving(false)
      }
    },
    [adoptConfig, conflict, toast],
  )

  const value = useMemo<ConfigContextValue>(
    () => ({
      config,
      loading,
      source,
      error,
      saving,
      dirty,
      saveError,
      refresh,
      mutate,
      replaceConfig,
      adoptConfig,
      retrySave,
    }),
    [config, loading, source, error, saving, dirty, saveError, refresh, mutate, replaceConfig, adoptConfig, retrySave],
  )

  return (
    <ConfigContext.Provider value={value}>
      {children}
      <Modal
        open={Boolean(conflict)}
        onClose={() => undefined}
        hideClose
        closeOnBackdrop={false}
        busy={resolving}
        size="sm"
        title="Конфигурация уже изменена"
        description="Пока вы редактировали, конфигурация изменилась на другом устройстве или во вкладке. Выберите, какую версию сохранить."
        footer={
          <>
            <Button variant="secondary" onClick={() => void resolveConflict('reload')} loading={resolving}>
              Загрузить серверную
            </Button>
            <Button variant="primary" onClick={() => void resolveConflict('overwrite')} loading={resolving}>
              Сохранить мою версию
            </Button>
          </>
        }
      >
        <div className="conflict-note">
          <p>
            «Загрузить серверную» отбросит локальные изменения. «Сохранить мою версию» перезапишет серверную
            конфигурацию текущими правками.
          </p>
        </div>
      </Modal>
    </ConfigContext.Provider>
  )
}
