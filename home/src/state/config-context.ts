import { createContext, useContext } from 'react'
import type { Config } from '../../shared/types'

export interface ConfigContextValue {
  config: Config | null
  loading: boolean
  source: 'server' | 'cache' | null
  error: string | null
  saving: boolean
  dirty: boolean
  saveError: string | null
  refresh: () => Promise<void>
  mutate: (mutator: (config: Config) => Config, options?: { successMessage?: string }) => Promise<Config | null>
  replaceConfig: (next: Config, force?: boolean) => Promise<Config>
  adoptConfig: (next: Config) => void
  retrySave: () => Promise<void>
}

export const ConfigContext = createContext<ConfigContextValue | null>(null)

export function useConfig(): ConfigContextValue {
  const context = useContext(ConfigContext)
  if (!context) throw new Error('useConfig must be used within ConfigProvider')
  return context
}
