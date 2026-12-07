import { afterEach, describe, expect, it, vi } from 'vitest'
import { createSeedConfig } from '../shared/defaults'
import type { Config } from '../shared/types'
import { HealthMonitor } from '../server/health'

function singleAppConfig(): Config {
  const config = createSeedConfig()
  config.apps = config.apps.map((app) => ({
    ...app,
    checkStatus: app.id === 'app-navidrome',
    healthUrl: '',
  }))
  config.settings.status.enabled = true
  config.settings.status.intervalSec = 60
  config.settings.status.timeoutMs = 2000
  return config
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('HealthMonitor', () => {
  it('returns a disabled snapshot when monitoring is off', async () => {
    const config = singleAppConfig()
    config.settings.status.enabled = false
    const status = await new HealthMonitor().get(config, 'https://example.test')
    expect(status).toEqual({ enabled: false, intervalSec: 60, checkedAt: null, apps: {} })
  })

  it('marks 2xx responses online with latency', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 200 })))
    const status = await new HealthMonitor().get(singleAppConfig(), 'https://example.test')
    expect(status.enabled).toBe(true)
    expect(status.apps['app-navidrome']?.state).toBe('online')
    expect(status.apps['app-navidrome']?.latencyMs).toBeTypeOf('number')
  })

  it('marks 5xx responses offline', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 503 })))
    const status = await new HealthMonitor().get(singleAppConfig(), 'https://example.test')
    expect(status.apps['app-navidrome']?.state).toBe('offline')
    expect(status.apps['app-navidrome']?.detail).toBe('HTTP 503')
  })

  it('marks timeouts unknown instead of offline', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        const error = new Error('timed out')
        error.name = 'TimeoutError'
        throw error
      }),
    )
    const status = await new HealthMonitor().get(singleAppConfig(), 'https://example.test')
    expect(status.apps['app-navidrome']?.state).toBe('unknown')
    expect(status.apps['app-navidrome']?.detail).toBe('таймаут')
  })

  it('marks network errors offline', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('fetch failed')
      }),
    )
    const status = await new HealthMonitor().get(singleAppConfig(), 'https://example.test')
    expect(status.apps['app-navidrome']?.state).toBe('offline')
  })

  it('caches results for the configured interval', async () => {
    const fetchMock = vi.fn(async () => new Response('', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const monitor = new HealthMonitor()
    const config = singleAppConfig()
    await monitor.get(config, 'https://example.test')
    await monitor.get(config, 'https://example.test')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('refreshes regardless of the cache', async () => {
    const fetchMock = vi.fn(async () => new Response('', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const monitor = new HealthMonitor()
    const config = singleAppConfig()
    await monitor.get(config, 'https://example.test')
    await monitor.refresh(config, 'https://example.test')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('resolves root-relative health URLs against the public origin', async () => {
    const fetchMock = vi.fn(async (_input: string | URL | Request) => new Response('', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const config = singleAppConfig()
    config.apps = config.apps.map((app) =>
      app.id === 'app-navidrome' ? { ...app, healthUrl: '/custom-health' } : app,
    )
    await new HealthMonitor().get(config, 'https://orpheus.test')
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe('https://orpheus.test/custom-health')
  })

  it('reports unknown for an invalid health URL', async () => {
    const fetchMock = vi.fn(async () => new Response('', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const config = singleAppConfig()
    config.apps = config.apps.map((app) =>
      app.id === 'app-navidrome' ? { ...app, healthUrl: 'javascript:alert(1)' } : app,
    )
    const status = await new HealthMonitor().get(config, 'https://orpheus.test')
    expect(status.apps['app-navidrome']?.state).toBe('unknown')
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
