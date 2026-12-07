import { validateLinkUrl } from '../shared/validation'
import type { AppEntry, AppStatus, Config, HealthState, StatusResponse } from '../shared/types'

const CONCURRENCY = 6

interface CacheState {
  signature: string
  checkedAt: string | null
  statuses: Record<string, AppStatus>
}

function signatureFor(config: Config): string {
  return JSON.stringify(
    config.apps
      .filter((app) => app.checkStatus)
      .map((app) => [app.id, app.url, app.healthUrl, config.settings.status.timeoutMs]),
  )
}

function resolveTarget(app: AppEntry, origin: string): string | null {
  const raw = (app.healthUrl || app.url).trim()
  if (!raw) return null
  if (validateLinkUrl(raw, { required: true, allowRelative: true })) return null
  if (raw.startsWith('/')) {
    try {
      return new URL(raw, origin).toString()
    } catch {
      return null
    }
  }
  return raw
}

function stateForError(error: unknown): { state: HealthState; detail: string } {
  const name = error instanceof Error ? error.name : ''
  if (name === 'TimeoutError' || name === 'AbortError') {
    return { state: 'unknown', detail: 'таймаут' }
  }
  return { state: 'offline', detail: 'нет ответа' }
}

export class HealthMonitor {
  private cache: CacheState = { signature: '', checkedAt: null, statuses: {} }
  private inFlight: Promise<StatusResponse> | null = null

  async get(config: Config, origin: string): Promise<StatusResponse> {
    if (!config.settings.status.enabled) {
      return { enabled: false, intervalSec: config.settings.status.intervalSec, checkedAt: null, apps: {} }
    }

    const signature = signatureFor(config)
    const intervalMs = Math.max(30, config.settings.status.intervalSec) * 1000
    const fresh =
      this.cache.signature === signature &&
      this.cache.checkedAt !== null &&
      Date.now() - Date.parse(this.cache.checkedAt) < intervalMs

    if (fresh) return this.snapshot(config)

    if (this.inFlight) return this.inFlight
    this.inFlight = this.runChecks(config, origin, signature).finally(() => {
      this.inFlight = null
    })
    return this.inFlight
  }

  async refresh(config: Config, origin: string): Promise<StatusResponse> {
    if (!config.settings.status.enabled) {
      return { enabled: false, intervalSec: config.settings.status.intervalSec, checkedAt: null, apps: {} }
    }
    const signature = signatureFor(config)
    if (this.inFlight) return this.inFlight
    this.inFlight = this.runChecks(config, origin, signature).finally(() => {
      this.inFlight = null
    })
    return this.inFlight
  }

  private snapshot(config: Config): StatusResponse {
    const allowed = new Set(config.apps.filter((app) => app.checkStatus).map((app) => app.id))
    const statuses: Record<string, AppStatus> = {}
    for (const [id, status] of Object.entries(this.cache.statuses)) {
      if (allowed.has(id)) statuses[id] = status
    }
    return {
      enabled: true,
      intervalSec: config.settings.status.intervalSec,
      checkedAt: this.cache.checkedAt,
      apps: statuses,
    }
  }

  private async runChecks(config: Config, origin: string, signature: string): Promise<StatusResponse> {
    const checkedAt = new Date().toISOString()
    const apps = config.apps.filter((app) => app.checkStatus)
    const statuses: Record<string, AppStatus> = {}
    const queue = [...apps]

    const workers = Array.from({ length: Math.min(CONCURRENCY, Math.max(1, queue.length)) }, async () => {
      while (queue.length > 0) {
        const app = queue.shift()
        if (!app) break
        statuses[app.id] = await this.checkOne(app, origin, config.settings.status.timeoutMs)
      }
    })

    await Promise.all(workers)
    this.cache = { signature, checkedAt, statuses }
    return {
      enabled: true,
      intervalSec: config.settings.status.intervalSec,
      checkedAt,
      apps: statuses,
    }
  }

  private async checkOne(app: AppEntry, origin: string, timeoutMs: number): Promise<AppStatus> {
    const target = resolveTarget(app, origin)
    if (!target) {
      return { state: 'unknown', checkedAt: new Date().toISOString(), latencyMs: null, detail: 'некорректный URL' }
    }
    const started = performance.now()
    try {
      const response = await fetch(target, {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(Math.max(1000, Math.min(timeoutMs, 10_000))),
        headers: {
          Accept: '*/*',
          'User-Agent': 'Orpheus-Home/1.0 (availability check)',
        },
      })
      const latencyMs = Math.round(performance.now() - started)
      try {
        await response.body?.cancel()
      } catch {
        // Body cancellation is best effort.
      }
      if (response.status >= 500) {
        return { state: 'offline', checkedAt: new Date().toISOString(), latencyMs, detail: `HTTP ${response.status}` }
      }
      return { state: 'online', checkedAt: new Date().toISOString(), latencyMs }
    } catch (error) {
      const latencyMs = Math.round(performance.now() - started)
      const { state, detail } = stateForError(error)
      return { state, checkedAt: new Date().toISOString(), latencyMs, detail }
    }
  }
}
