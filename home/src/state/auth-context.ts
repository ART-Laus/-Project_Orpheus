import { createContext, useContext } from 'react'
import type { AuthStatus } from '../../shared/types'

export interface AuthContextValue {
  status: AuthStatus | null
  loading: boolean
  error: string | null
  refresh: () => Promise<AuthStatus | null>
  login: (password: string) => Promise<void>
  setup: (password: string) => Promise<void>
  logout: () => Promise<void>
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>
  ensureAuth: () => Promise<boolean>
  openAuth: () => void
  cancelAuth: () => void
}

export const AuthContext = createContext<AuthContextValue | null>(null)

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext)
  if (!context) throw new Error('useAuth must be used within AuthProvider')
  return context
}
