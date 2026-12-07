import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { chmod, mkdir, open, readFile, rename } from 'node:fs/promises'
import path from 'node:path'
import type { Request, Response } from 'express'
import type { AuthStatus } from '../shared/types'

const COOKIE_NAME = 'orpheus_home_session'
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000
const MAX_SESSIONS = 32
const LOGIN_WINDOW_MS = 5 * 60 * 1000
const LOGIN_MAX_ATTEMPTS = 6

const SCRYPT_N = 16_384
const SCRYPT_R = 8
const SCRYPT_P = 1
const SCRYPT_KEYLEN = 64
const SCRYPT_MAXMEM = 64 * 1024 * 1024

interface StoredPassword {
  version: 1
  algo: 'scrypt'
  N: number
  r: number
  p: number
  salt: string
  hash: string
}

interface Session {
  expiresAt: number
}

interface RateBucket {
  count: number
  resetAt: number
}

export interface AuthResult {
  ok: boolean
  status?: number
  error?: string
  retryAfterSec?: number
}

function scryptAsync(password: string, salt: Buffer, keylen: number, options: { N: number; r: number; p: number; maxmem: number }): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, keylen, options, (error, key) => {
      if (error) reject(error)
      else resolve(key)
    })
  })
}

function validatePassword(password: unknown): string | null {
  if (typeof password !== 'string') return 'Пароль должен быть строкой'
  if (password.length < 8) return 'Пароль должен содержать минимум 8 символов'
  if (password.length > 200) return 'Пароль слишком длинный'
  return null
}

function normalizeCookiePath(value: string | undefined): string {
  const trimmed = value?.trim()
  if (!trimmed || !trimmed.startsWith('/')) return '/'
  if (/[\u0000-\u001f\u007f;]/.test(trimmed) || trimmed.includes('..')) return '/'
  const normalized = trimmed.replace(/\/+$/, '')
  return normalized || '/'
}

function parseCookies(header: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {}
  if (!header) return cookies
  for (const part of header.split(';')) {
    const index = part.indexOf('=')
    if (index < 0) continue
    const key = part.slice(0, index).trim()
    const value = part.slice(index + 1).trim()
    if (key) cookies[key] = decodeURIComponent(value)
  }
  return cookies
}

export class AuthService {
  private readonly authFile: string
  private readonly dataDir: string
  private password: StoredPassword | null = null
  private readonly sessions = new Map<string, Session>()
  private readonly attempts = new Map<string, RateBucket>()
  private readonly secureCookies: boolean
  private readonly cookiePath: string

  constructor(dataDir: string, options: { secureCookies?: boolean; cookiePath?: string } = {}) {
    this.dataDir = path.resolve(dataDir)
    this.authFile = path.join(this.dataDir, 'auth.json')
    this.secureCookies = options.secureCookies ?? false
    this.cookiePath = normalizeCookiePath(options.cookiePath)
  }

  async init(bootstrapPassword?: string): Promise<void> {
    await mkdir(this.dataDir, { recursive: true, mode: 0o700 })
    let raw: string | null = null
    try {
      raw = await readFile(this.authFile, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }

    if (raw) {
      let parsed: StoredPassword
      try {
        parsed = JSON.parse(raw) as StoredPassword
      } catch {
        throw new Error('auth.json повреждён. Исправьте или удалите его вручную, чтобы задать пароль заново.')
      }
      if (
        parsed.version !== 1 ||
        parsed.algo !== 'scrypt' ||
        typeof parsed.salt !== 'string' ||
        typeof parsed.hash !== 'string' ||
        typeof parsed.N !== 'number'
      ) {
        throw new Error('auth.json имеет неверный формат. Удалите его вручную, чтобы задать пароль заново.')
      }
      this.password = parsed
      return
    }

    if (bootstrapPassword) {
      const error = validatePassword(bootstrapPassword)
      if (error) throw new Error(`ORPHEUS_ADMIN_PASSWORD: ${error}`)
      this.password = await this.hashPassword(bootstrapPassword)
      await this.savePassword(this.password)
      console.log('[orpheus-home] admin password initialised from the environment')
    }
  }

  get configured(): boolean {
    return this.password !== null
  }

  status(req: Request): AuthStatus {
    return { configured: this.configured, authenticated: this.isAuthenticated(req) }
  }

  isAuthenticated(req: Request): boolean {
    const token = parseCookies(req.headers.cookie)[COOKIE_NAME]
    if (!token) return false
    const session = this.sessions.get(token)
    if (!session) return false
    if (session.expiresAt <= Date.now()) {
      this.sessions.delete(token)
      return false
    }
    return true
  }

  async setup(password: unknown, req: Request, res: Response): Promise<AuthResult> {
    if (this.configured) return { ok: false, status: 409, error: 'Администратор уже настроен' }
    const error = validatePassword(password)
    if (error) return { ok: false, status: 400, error }
    this.password = await this.hashPassword(password as string)
    await this.savePassword(this.password)
    this.createSession(req, res)
    return { ok: true }
  }

  async login(password: unknown, req: Request, res: Response): Promise<AuthResult> {
    if (!this.configured) return { ok: false, status: 409, error: 'Сначала задайте пароль администратора' }
    const key = this.clientKey(req)
    const bucket = this.attempts.get(key)
    const now = Date.now()
    if (bucket && bucket.resetAt > now && bucket.count >= LOGIN_MAX_ATTEMPTS) {
      return {
        ok: false,
        status: 429,
        error: 'Слишком много попыток. Попробуйте позже.',
        retryAfterSec: Math.ceil((bucket.resetAt - now) / 1000),
      }
    }
    if (typeof password !== 'string' || password.length === 0 || password.length > 200) {
      this.recordFailure(key, now)
      return { ok: false, status: 401, error: 'Неверный пароль' }
    }
    const valid = await this.verifyPassword(password, this.password!)
    if (!valid) {
      this.recordFailure(key, now)
      return { ok: false, status: 401, error: 'Неверный пароль' }
    }
    this.attempts.delete(key)
    this.createSession(req, res)
    return { ok: true }
  }

  logout(req: Request, res: Response): void {
    const token = parseCookies(req.headers.cookie)[COOKIE_NAME]
    if (token) this.sessions.delete(token)
    res.clearCookie(COOKIE_NAME, { path: this.cookiePath })
  }

  async changePassword(current: unknown, next: unknown, req: Request, res: Response): Promise<AuthResult> {
    if (!this.configured) return { ok: false, status: 409, error: 'Администратор ещё не настроен' }
    if (!this.isAuthenticated(req)) return { ok: false, status: 401, error: 'Требуется авторизация' }
    const currentError = typeof current !== 'string' ? 'Введите текущий пароль' : null
    if (currentError) return { ok: false, status: 400, error: currentError }
    if (!(await this.verifyPassword(current as string, this.password!))) {
      return { ok: false, status: 401, error: 'Текущий пароль неверен' }
    }
    const nextError = validatePassword(next)
    if (nextError) return { ok: false, status: 400, error: nextError }
    this.password = await this.hashPassword(next as string)
    await this.savePassword(this.password)
    this.sessions.clear()
    this.createSession(req, res)
    return { ok: true }
  }

  private clientKey(req: Request): string {
    return req.ip || req.socket.remoteAddress || 'unknown'
  }

  private recordFailure(key: string, now: number): void {
    const bucket = this.attempts.get(key)
    if (!bucket || bucket.resetAt <= now) {
      this.attempts.set(key, { count: 1, resetAt: now + LOGIN_WINDOW_MS })
      return
    }
    bucket.count += 1
  }

  private createSession(req: Request, res: Response): void {
    this.pruneSessions()
    if (this.sessions.size >= MAX_SESSIONS) {
      const oldest = [...this.sessions.entries()].sort((a, b) => a[1].expiresAt - b[1].expiresAt)[0]
      if (oldest) this.sessions.delete(oldest[0])
    }
    const token = randomBytes(32).toString('base64url')
    this.sessions.set(token, { expiresAt: Date.now() + SESSION_TTL_MS })
    res.cookie(COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: this.secureCookies || req.secure || req.get('x-forwarded-proto') === 'https',
      maxAge: SESSION_TTL_MS,
      path: this.cookiePath,
    })
  }

  private pruneSessions(): void {
    const now = Date.now()
    for (const [token, session] of this.sessions) {
      if (session.expiresAt <= now) this.sessions.delete(token)
    }
    for (const [key, bucket] of this.attempts) {
      if (bucket.resetAt <= now) this.attempts.delete(key)
    }
  }

  private async hashPassword(password: string): Promise<StoredPassword> {
    const salt = randomBytes(16)
    const hash = await scryptAsync(password, salt, SCRYPT_KEYLEN, {
      N: SCRYPT_N,
      r: SCRYPT_R,
      p: SCRYPT_P,
      maxmem: SCRYPT_MAXMEM,
    })
    return {
      version: 1,
      algo: 'scrypt',
      N: SCRYPT_N,
      r: SCRYPT_R,
      p: SCRYPT_P,
      salt: salt.toString('base64'),
      hash: hash.toString('base64'),
    }
  }

  private async verifyPassword(password: string, stored: StoredPassword): Promise<boolean> {
    try {
      const salt = Buffer.from(stored.salt, 'base64')
      const expected = Buffer.from(stored.hash, 'base64')
      const actual = await scryptAsync(password, salt, expected.length, {
        N: stored.N,
        r: stored.r,
        p: stored.p,
        maxmem: SCRYPT_MAXMEM,
      })
      return actual.length === expected.length && timingSafeEqual(actual, expected)
    } catch {
      return false
    }
  }

  private async savePassword(password: StoredPassword): Promise<void> {
    await mkdir(this.dataDir, { recursive: true, mode: 0o700 })
    const tmpPath = `${this.authFile}.tmp-${process.pid}-${Date.now()}`
    const handle = await open(tmpPath, 'w', 0o600)
    try {
      await handle.writeFile(`${JSON.stringify(password, null, 2)}\n`, 'utf8')
      await handle.sync()
    } finally {
      await handle.close()
    }
    await rename(tmpPath, this.authFile)
    await chmod(this.authFile, 0o600).catch(() => undefined)
  }
}
