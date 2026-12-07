import express, { type Express, type NextFunction, type Request, type Response } from 'express'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseConfig } from '../shared/validation'
import type { BackupInfo, Config } from '../shared/types'
import { AuthService } from './auth'
import { BackupNotFoundError, ConfigConflictError, ConfigStore } from './config-store'
import { HealthMonitor } from './health'

export interface CreateAppOptions {
  dataDir: string
  clientDir?: string
  publicOrigin?: string
  adminPassword?: string
  secureCookies?: boolean
  cookiePath?: string
  logger?: boolean
}

export interface CreatedApp {
  app: Express
  store: ConfigStore
  auth: AuthService
  health: HealthMonitor
}

type AsyncHandler = (req: Request, res: Response) => Promise<unknown> | unknown

function wrap(handler: AsyncHandler) {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(handler(req, res)).catch(next)
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function sendError(
  res: Response,
  status: number,
  error: string,
  options: { code?: string; details?: string[] } = {},
): void {
  res.status(status).json({ error, ...options })
}

function originFor(req: Request, publicOrigin?: string): string {
  if (publicOrigin) return publicOrigin.replace(/\/$/, '')
  const forwardedProto = req.get('x-forwarded-proto')?.split(',')[0]?.trim()
  const forwardedHost = req.get('x-forwarded-host')?.split(',')[0]?.trim()
  const proto = forwardedProto || req.protocol || 'http'
  const host = forwardedHost || req.get('host')
  return host ? `${proto}://${host}` : 'http://127.0.0.1'
}

export async function createApp(options: CreateAppOptions): Promise<CreatedApp> {
  const logger = options.logger ?? true
  const dataDir = path.resolve(options.dataDir)
  const store = new ConfigStore(dataDir)
  const auth = new AuthService(dataDir, { secureCookies: options.secureCookies, cookiePath: options.cookiePath })
  const health = new HealthMonitor()

  await store.init()
  await auth.init(options.adminPassword)

  const app = express()
  app.disable('x-powered-by')
  app.set('trust proxy', 1)

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('X-Frame-Options', 'DENY')
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
    if (process.env.NODE_ENV === 'production') {
      res.setHeader(
        'Content-Security-Policy',
        [
          "default-src 'self'",
          "base-uri 'self'",
          "frame-ancestors 'none'",
          "form-action 'self'",
          "img-src 'self' data: blob: https: http:",
          "font-src 'self'",
          "style-src 'self' 'unsafe-inline'",
          "script-src 'self'",
          "connect-src 'self'",
          "object-src 'none'",
        ].join('; '),
      )
    }
    next()
  })

  app.use(express.json({ limit: '2mb', type: ['application/json', 'application/*+json'] }))

  app.use('/api', (req, res, next) => {
    if (!logger) return next()
    const started = Date.now()
    res.on('finish', () => {
      console.log(`${new Date().toISOString()} ${req.method} ${req.originalUrl} ${res.statusCode} ${Date.now() - started}ms`)
    })
    next()
  })

  app.use('/api', (req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next()
    if (process.env.NODE_ENV !== 'production') return next()
    const origin = req.get('origin')
    if (!origin) return next()
    try {
      const parsed = new URL(origin)
      const host = req.get('x-forwarded-host')?.split(',')[0]?.trim() || req.get('host')
      if (!host || parsed.host !== host) {
        sendError(res, 403, 'Запрос с другого origin отклонён', { code: 'ORIGIN_REJECTED' })
        return
      }
    } catch {
      sendError(res, 403, 'Некорректный origin', { code: 'ORIGIN_REJECTED' })
      return
    }
    next()
  })

  const requireAuth = (req: Request, res: Response, next: NextFunction) => {
    if (!auth.isAuthenticated(req)) {
      sendError(res, 401, 'Требуется авторизация', { code: 'AUTH_REQUIRED' })
      return
    }
    next()
  }

  app.get('/healthz', (_req, res) => {
    res.type('text/plain').send('ok')
  })

  app.get('/robots.txt', (_req, res) => {
    res.type('text/plain').send('User-agent: *\nDisallow: /\n')
  })

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, version: process.env.ORPHEUS_VERSION || '1.0.0', uptimeSec: Math.round(process.uptime()) })
  })

  app.get('/api/meta', (_req, res) => {
    const config = store.getConfig()
    res.json({
      version: process.env.ORPHEUS_VERSION || '1.0.0',
      uptimeSec: Math.round(process.uptime()),
      authConfigured: auth.configured,
      revision: config.revision,
      updatedAt: config.updatedAt,
    })
  })

  app.get('/api/auth/status', (req, res) => {
    res.json(auth.status(req))
  })

  app.post(
    '/api/auth/setup',
    wrap(async (req, res) => {
      const body = isRecord(req.body) ? req.body : {}
      const result = await auth.setup(body.password, req, res)
      if (!result.ok) {
        sendError(res, result.status ?? 400, result.error ?? 'Не удалось настроить администратора')
        return
      }
      res.status(201).json({ configured: true, authenticated: true })
    }),
  )

  app.post(
    '/api/auth/login',
    wrap(async (req, res) => {
      const body = isRecord(req.body) ? req.body : {}
      const result = await auth.login(body.password, req, res)
      if (!result.ok) {
        if (result.retryAfterSec) res.setHeader('Retry-After', String(result.retryAfterSec))
        sendError(res, result.status ?? 401, result.error ?? 'Неверный пароль')
        return
      }
      res.json({ configured: true, authenticated: true })
    }),
  )

  app.post('/api/auth/logout', (req, res) => {
    auth.logout(req, res)
    res.status(204).end()
  })

  app.post(
    '/api/auth/password',
    wrap(async (req, res) => {
      if (!auth.isAuthenticated(req)) {
        sendError(res, 401, 'Требуется авторизация', { code: 'AUTH_REQUIRED' })
        return
      }
      const body = isRecord(req.body) ? req.body : {}
      const result = await auth.changePassword(body.currentPassword, body.newPassword, req, res)
      if (!result.ok) {
        sendError(res, result.status ?? 400, result.error ?? 'Не удалось сменить пароль')
        return
      }
      res.json({ ok: true })
    }),
  )

  app.get('/api/config', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.json({ config: store.getConfig() })
  })

  app.put(
    '/api/config',
    wrap(async (req, res) => {
      if (!auth.isAuthenticated(req)) {
        sendError(res, 401, 'Требуется авторизация', { code: 'AUTH_REQUIRED' })
        return
      }
      const body = isRecord(req.body) ? req.body : {}
      const parsed = parseConfig(body.config)
      if (!parsed.ok) {
        sendError(res, 400, 'Конфигурация не прошла проверку', { code: 'INVALID_CONFIG', details: parsed.errors })
        return
      }
      const expectedRevision = typeof body.expectedRevision === 'number' ? body.expectedRevision : undefined
      const force = body.force === true
      try {
        const saved = await store.replace(parsed.value, expectedRevision, force)
        res.json({ config: saved })
      } catch (error) {
        if (error instanceof ConfigConflictError) {
          res.status(409).json({
            error: 'Конфигурация уже изменена в другой сессии',
            code: 'REVISION_CONFLICT',
            currentRevision: error.currentRevision,
          })
          return
        }
        throw error
      }
    }),
  )

  app.get(
    '/api/backups',
    requireAuth,
    wrap(async (_req, res) => {
      res.json({ backups: await store.listBackups() })
    }),
  )

  app.post(
    '/api/backups',
    requireAuth,
    wrap(async (_req, res) => {
      const backup = await store.createBackup()
      res.status(201).json({ backup, backups: await store.listBackups() })
    }),
  )

  app.get(
    '/api/backups/:name',
    requireAuth,
    wrap(async (req, res) => {
      const name = String(req.params.name ?? '')
      try {
        const config = await store.readBackup(name)
        res.setHeader('Content-Type', 'application/json; charset=utf-8')
        res.setHeader('Content-Disposition', `attachment; filename="${name}"`)
        res.send(`${JSON.stringify(config, null, 2)}\n`)
      } catch (error) {
        if (error instanceof BackupNotFoundError) {
          sendError(res, 404, 'Резервная копия не найдена')
          return
        }
        throw error
      }
    }),
  )

  app.post(
    '/api/backups/:name/restore',
    requireAuth,
    wrap(async (req, res) => {
      const name = String(req.params.name ?? '')
      try {
        const config = await store.restoreBackup(name)
        res.json({ config })
      } catch (error) {
        if (error instanceof BackupNotFoundError) {
          sendError(res, 404, 'Резервная копия не найдена')
          return
        }
        throw error
      }
    }),
  )

  app.delete(
    '/api/backups/:name',
    requireAuth,
    wrap(async (req, res) => {
      try {
        await store.deleteBackup(String(req.params.name ?? ''))
        res.status(204).end()
      } catch (error) {
        if (error instanceof BackupNotFoundError) {
          sendError(res, 404, 'Резервная копия не найдена')
          return
        }
        throw error
      }
    }),
  )

  app.get(
    '/api/export',
    requireAuth,
    wrap(async (_req, res) => {
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')
      res.setHeader('Content-Type', 'application/json; charset=utf-8')
      res.setHeader('Content-Disposition', `attachment; filename="orpheus-home-${stamp}.json"`)
      res.send(store.exportJson())
    }),
  )

  app.get(
    '/api/status',
    wrap(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store')
      const config = store.getConfig()
      const status = await health.get(config, originFor(req, options.publicOrigin))
      res.json(status)
    }),
  )

  app.post(
    '/api/status/refresh',
    requireAuth,
    wrap(async (req, res) => {
      res.setHeader('Cache-Control', 'no-store')
      const config = store.getConfig()
      const status = await health.refresh(config, originFor(req, options.publicOrigin))
      res.json(status)
    }),
  )

  app.use('/api', (_req, res) => {
    sendError(res, 404, 'API endpoint not found', { code: 'NOT_FOUND' })
  })

  const clientDir = options.clientDir ? path.resolve(options.clientDir) : undefined
  const hasClient = clientDir ? existsSync(path.join(clientDir, 'index.html')) : false
  if (clientDir && hasClient) {
    app.use(
      express.static(clientDir, {
        index: false,
        maxAge: '1h',
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('index.html')) res.setHeader('Cache-Control', 'no-cache')
        },
      }),
    )
    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return next()
      res.setHeader('Cache-Control', 'no-cache')
      res.sendFile(path.join(clientDir, 'index.html'))
    })
  } else {
    app.get('/', (_req, res) => {
      res
        .status(503)
        .type('text/plain')
        .send('Orpheus Home API is running. The frontend is not built yet — run `npm run build`.\n')
    })
  }

  app.use((_req: Request, res: Response) => {
    sendError(res, 404, 'Not found', { code: 'NOT_FOUND' })
  })

  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const candidate = error as { type?: string; status?: number; message?: string }
    if (candidate?.type === 'entity.too.large') {
      sendError(res, 413, 'Слишком большой запрос', { code: 'PAYLOAD_TOO_LARGE' })
      return
    }
    if (candidate instanceof SyntaxError && (candidate as SyntaxError & { status?: number }).status === 400) {
      sendError(res, 400, 'Некорректный JSON в запросе', { code: 'INVALID_JSON' })
      return
    }
    console.error('[orpheus-home] unhandled error:', error)
    if (res.headersSent) return
    sendError(res, 500, 'Внутренняя ошибка сервера', { code: 'INTERNAL_ERROR' })
  })

  return { app, store, auth, health }
}

export function defaultClientDir(): string {
  const here = path.dirname(fileURLToPath(import.meta.url))
  return path.resolve(here, '../client')
}

export type { BackupInfo, Config }
