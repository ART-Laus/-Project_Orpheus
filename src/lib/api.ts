import type {
  ApiErrorBody,
  AuthStatus,
  BackupInfo,
  Config,
  StatusResponse,
} from '../../shared/types'

const BASE = (import.meta.env.BASE_URL || '/').replace(/\/$/, '')
const API_ROOT = `${BASE}/api`

export class ApiRequestError extends Error {
  readonly status: number
  readonly code?: string
  readonly details?: string[]
  readonly currentRevision?: number

  constructor(status: number, message: string, code?: string, details?: string[], currentRevision?: number) {
    super(message)
    this.name = 'ApiRequestError'
    this.status = status
    this.code = code
    this.details = details
    this.currentRevision = currentRevision
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers)
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json')
  const response = await fetch(`${API_ROOT}${path}`, {
    ...init,
    headers,
    credentials: 'same-origin',
    cache: 'no-store',
  })
  if (!response.ok) {
    let body: ApiErrorBody | null = null
    try {
      body = (await response.json()) as ApiErrorBody
    } catch {
      // Non-JSON error response.
    }
    throw new ApiRequestError(
      response.status,
      body?.error || `HTTP ${response.status}`,
      body?.code,
      body?.details,
      body?.currentRevision,
    )
  }
  if (response.status === 204) return undefined as T
  return (await response.json()) as T
}

async function download(path: string, fallbackName: string): Promise<void> {
  const response = await fetch(`${API_ROOT}${path}`, { credentials: 'same-origin', cache: 'no-store' })
  if (!response.ok) {
    let message = `HTTP ${response.status}`
    try {
      const body = (await response.json()) as ApiErrorBody
      message = body.error || message
    } catch {
      // Ignore.
    }
    throw new ApiRequestError(response.status, message)
  }
  const disposition = response.headers.get('Content-Disposition') || ''
  const match = /filename="([^"]+)"/i.exec(disposition)
  const filename = match?.[1] || fallbackName
  const blob = await response.blob()
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
}

export const api = {
  getConfig: () => request<{ config: Config }>('/config'),
  saveConfig: (config: Config, expectedRevision: number, force = false) =>
    request<{ config: Config }>('/config', {
      method: 'PUT',
      body: JSON.stringify({ config, expectedRevision, force }),
    }),

  authStatus: () => request<AuthStatus>('/auth/status'),
  setup: (password: string) =>
    request<AuthStatus>('/auth/setup', { method: 'POST', body: JSON.stringify({ password }) }),
  login: (password: string) =>
    request<AuthStatus>('/auth/login', { method: 'POST', body: JSON.stringify({ password }) }),
  logout: () => request<void>('/auth/logout', { method: 'POST' }),
  changePassword: (currentPassword: string, newPassword: string) =>
    request<{ ok: true }>('/auth/password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, newPassword }),
    }),

  status: () => request<StatusResponse>('/status'),
  refreshStatus: () => request<StatusResponse>('/status/refresh', { method: 'POST' }),

  listBackups: () => request<{ backups: BackupInfo[] }>('/backups'),
  createBackup: () =>
    request<{ backup: BackupInfo; backups: BackupInfo[] }>('/backups', { method: 'POST' }),
  restoreBackup: (name: string) =>
    request<{ config: Config }>(`/backups/${encodeURIComponent(name)}/restore`, { method: 'POST' }),
  deleteBackup: (name: string) =>
    request<void>(`/backups/${encodeURIComponent(name)}`, { method: 'DELETE' }),

  exportConfig: () => download('/export', 'orpheus-home-export.json'),
  downloadBackup: (name: string) => download(`/backups/${encodeURIComponent(name)}`, name),

  meta: () =>
    request<{
      version: string
      uptimeSec: number
      authConfigured: boolean
      revision: number
      updatedAt: string
    }>('/meta'),
}
