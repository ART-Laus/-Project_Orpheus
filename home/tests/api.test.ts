import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import request from 'supertest'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createApp, type CreatedApp } from '../server/app'

const PASSWORD = 'correct-horse-battery'

let dataDir: string
let created: CreatedApp

async function boot(options: { adminPassword?: string | null; cookiePath?: string } = {}): Promise<void> {
  created = await createApp({
    dataDir,
    adminPassword: options.adminPassword === null ? undefined : options.adminPassword ?? PASSWORD,
    secureCookies: false,
    cookiePath: options.cookiePath,
    logger: false,
  })
}

async function freshDir(): Promise<void> {
  dataDir = await mkdtemp(path.join(tmpdir(), 'orpheus-api-'))
}

beforeEach(async () => {
  await freshDir()
  await boot()
})

afterEach(async () => {
  await rm(dataDir, { recursive: true, force: true })
})

describe('public endpoints', () => {
  it('reports health without auth', async () => {
    const response = await request(created.app).get('/api/health')
    expect(response.status).toBe(200)
    expect(response.body.ok).toBe(true)
  })

  it('serves config and auth status without auth', async () => {
    const config = await request(created.app).get('/api/config')
    expect(config.status).toBe(200)
    expect(config.body.config.version).toBe(1)
    expect(config.body.config.apps.length).toBeGreaterThan(0)

    const status = await request(created.app).get('/api/auth/status')
    expect(status.status).toBe(200)
    expect(status.body).toEqual({ configured: true, authenticated: false })
  })

  it('returns 404 JSON for unknown API routes', async () => {
    const response = await request(created.app).get('/api/nope')
    expect(response.status).toBe(404)
    expect(response.body.code).toBe('NOT_FOUND')
  })
})

describe('write protection', () => {
  it('rejects anonymous config writes and backups', async () => {
    const put = await request(created.app).put('/api/config').send({ config: {} })
    expect(put.status).toBe(401)

    const backup = await request(created.app).post('/api/backups')
    expect(backup.status).toBe(401)

    const exportResponse = await request(created.app).get('/api/export')
    expect(exportResponse.status).toBe(401)
  })

  it('rejects wrong passwords', async () => {
    const response = await request(created.app).post('/api/auth/login').send({ password: 'wrong-password' })
    expect(response.status).toBe(401)
  })

  it('rate limits repeated failed logins', async () => {
    const agent = request.agent(created.app)
    for (let index = 0; index < 6; index += 1) {
      const response = await agent.post('/api/auth/login').send({ password: 'nope-nope' })
      expect(response.status).toBe(401)
    }
    const limited = await agent.post('/api/auth/login').send({ password: 'nope-nope' })
    expect(limited.status).toBe(429)
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0)
  })

  it('scopes the session cookie to the configured public sub-path', async () => {
    await boot({ cookiePath: '/home/' })
    const response = await request(created.app).post('/api/auth/login').send({ password: PASSWORD })
    expect(response.status).toBe(200)
    const setCookie = String(response.headers['set-cookie']?.[0] ?? '')
    expect(setCookie).toContain('Path=/home;')
  })

  it('falls back to the root cookie path for unsafe values', async () => {
    await boot({ cookiePath: '/home/../other;Domain=evil' })
    const response = await request(created.app).post('/api/auth/login').send({ password: PASSWORD })
    expect(response.status).toBe(200)
    const setCookie = String(response.headers['set-cookie']?.[0] ?? '')
    expect(setCookie).toContain('Path=/;')
  })
})

describe('authenticated flows', () => {
  async function login(agent: ReturnType<typeof request.agent>): Promise<void> {
    const response = await agent.post('/api/auth/login').send({ password: PASSWORD })
    expect(response.status).toBe(200)
    expect(response.body.authenticated).toBe(true)
  }

  it('logs in, saves config and detects revision conflicts', async () => {
    const agent = request.agent(created.app)
    await login(agent)

    const current = (await agent.get('/api/config')).body.config
    current.categories[0].name = 'Изменено'
    const saved = await agent.put('/api/config').send({ config: current, expectedRevision: current.revision })
    expect(saved.status).toBe(200)
    expect(saved.body.config.revision).toBe(current.revision + 1)
    expect(saved.body.config.categories[0].name).toBe('Изменено')

    const stale = await agent.put('/api/config').send({ config: current, expectedRevision: current.revision })
    expect(stale.status).toBe(409)
    expect(stale.body.code).toBe('REVISION_CONFLICT')
    expect(stale.body.currentRevision).toBe(current.revision + 1)
  })

  it('rejects invalid config payloads with details', async () => {
    const agent = request.agent(created.app)
    await login(agent)
    const response = await agent.put('/api/config').send({ config: { apps: [{ name: 'broken' }] } })
    expect(response.status).toBe(400)
    expect(response.body.code).toBe('INVALID_CONFIG')
    expect(Array.isArray(response.body.details)).toBe(true)
  })

  it('imports a valid config with force', async () => {
    const agent = request.agent(created.app)
    await login(agent)
    const current = (await agent.get('/api/config')).body.config
    current.settings.appearance.theme = 'amethyst'
    const response = await agent.put('/api/config').send({ config: current, force: true })
    expect(response.status).toBe(200)
    expect(response.body.config.settings.appearance.theme).toBe('amethyst')
  })

  it('creates, restores and deletes backups', async () => {
    const agent = request.agent(created.app)
    await login(agent)

    const createdBackup = await agent.post('/api/backups')
    expect(createdBackup.status).toBe(201)
    const name = createdBackup.body.backup.name as string
    expect(createdBackup.body.backups.length).toBe(1)

    const list = await agent.get('/api/backups')
    expect(list.body.backups[0].name).toBe(name)

    const download = await agent.get(`/api/backups/${name}`)
    expect(download.status).toBe(200)
    expect(download.headers['content-disposition']).toContain(name)

    const restore = await agent.post(`/api/backups/${name}/restore`)
    expect(restore.status).toBe(200)

    const removed = await agent.delete(`/api/backups/${name}`)
    expect(removed.status).toBe(204)

    const missing = await agent.delete(`/api/backups/${name}`)
    expect(missing.status).toBe(404)
  })

  it('exports the config as a download', async () => {
    const agent = request.agent(created.app)
    await login(agent)
    const response = await agent.get('/api/export')
    expect(response.status).toBe(200)
    expect(response.headers['content-disposition']).toContain('orpheus-home-')
    expect(JSON.parse(response.text).version).toBe(1)
  })

  it('logs out and invalidates the session', async () => {
    const agent = request.agent(created.app)
    await login(agent)
    const logout = await agent.post('/api/auth/logout')
    expect(logout.status).toBe(204)
    const after = await agent.get('/api/auth/status')
    expect(after.body.authenticated).toBe(false)
  })

  it('changes the password and keeps the session usable', async () => {
    const agent = request.agent(created.app)
    await login(agent)
    const wrong = await agent.post('/api/auth/password').send({ currentPassword: 'bad-password', newPassword: 'another-secret' })
    expect(wrong.status).toBe(401)

    const changed = await agent.post('/api/auth/password').send({ currentPassword: PASSWORD, newPassword: 'another-secret' })
    expect(changed.status).toBe(200)

    const oldLogin = await request(created.app).post('/api/auth/login').send({ password: PASSWORD })
    expect(oldLogin.status).toBe(401)

    const newLogin = await request(created.app).post('/api/auth/login').send({ password: 'another-secret' })
    expect(newLogin.status).toBe(200)
  })

  it('disables status checks when configured', async () => {
    const agent = request.agent(created.app)
    await login(agent)
    const current = (await agent.get('/api/config')).body.config
    current.settings.status.enabled = false
    await agent.put('/api/config').send({ config: current, expectedRevision: current.revision })

    const response = await request(created.app).get('/api/status')
    expect(response.status).toBe(200)
    expect(response.body.enabled).toBe(false)
  })
})

describe('first-run setup', () => {
  it('boots unconfigured and requires setup before login', async () => {
    await rm(dataDir, { recursive: true, force: true })
    await freshDir()
    await boot({ adminPassword: null })

    const status = await request(created.app).get('/api/auth/status')
    expect(status.body).toEqual({ configured: false, authenticated: false })

    const earlyLogin = await request(created.app).post('/api/auth/login').send({ password: PASSWORD })
    expect(earlyLogin.status).toBe(409)

    const short = await request(created.app).post('/api/auth/setup').send({ password: 'short' })
    expect(short.status).toBe(400)

    const agent = request.agent(created.app)
    const setup = await agent.post('/api/auth/setup').send({ password: PASSWORD })
    expect(setup.status).toBe(201)
    expect(setup.body.authenticated).toBe(true)

    const duplicate = await request(created.app).post('/api/auth/setup').send({ password: 'another-secret' })
    expect(duplicate.status).toBe(409)

    const config = await agent.get('/api/config')
    expect(config.status).toBe(200)
  })

  it('persists the bootstrap password across restarts', async () => {
    await boot()
    const restarted = await createApp({ dataDir, secureCookies: false, logger: false })
    const login = await request(restarted.app).post('/api/auth/login').send({ password: PASSWORD })
    expect(login.status).toBe(200)
  })
})
