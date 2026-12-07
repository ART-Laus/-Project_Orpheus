import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { createApp, defaultClientDir } from './app'

const production = process.env.NODE_ENV === 'production'
const dataDir = path.resolve(process.env.DATA_DIR || path.join(process.cwd(), 'data'))
const port = Number(process.env.PORT || (production ? 3000 : 3001))
const host = process.env.HOST || (production ? '0.0.0.0' : '127.0.0.1')

async function readAdminPassword(): Promise<string | undefined> {
  const passwordFile = process.env.ORPHEUS_ADMIN_PASSWORD_FILE
  if (passwordFile) {
    try {
      const content = await readFile(passwordFile, 'utf8')
      return content.replace(/\r?\n$/, '')
    } catch (error) {
      throw new Error(`Не удалось прочитать ORPHEUS_ADMIN_PASSWORD_FILE: ${(error as Error).message}`)
    }
  }
  return process.env.ORPHEUS_ADMIN_PASSWORD || undefined
}

async function main(): Promise<void> {
  const adminPassword = await readAdminPassword()
  const { app, store } = await createApp({
    dataDir,
    clientDir: production ? defaultClientDir() : undefined,
    publicOrigin: process.env.ORPHEUS_PUBLIC_ORIGIN,
    adminPassword,
    secureCookies: process.env.ORPHEUS_SECURE_COOKIES === '1',
    cookiePath: process.env.ORPHEUS_COOKIE_PATH,
    logger: process.env.LOG_REQUESTS !== '0',
  })

  const server = app.listen(port, host, () => {
    console.log(`[orpheus-home] listening on http://${host}:${port}`)
    console.log(`[orpheus-home] data directory: ${store.paths.dataDir}`)
    if (!process.env.ORPHEUS_PUBLIC_ORIGIN) {
      console.log('[orpheus-home] ORPHEUS_PUBLIC_ORIGIN is not set; relative health URLs use the request origin')
    }
  })

  const shutdown = (signal: string) => {
    console.log(`[orpheus-home] ${signal} received, shutting down`)
    server.close((error) => {
      if (error) {
        console.error('[orpheus-home] shutdown error:', error)
        process.exitCode = 1
      }
      process.exit()
    })
    setTimeout(() => process.exit(1), 10_000).unref()
  }

  process.on('SIGTERM', () => shutdown('SIGTERM'))
  process.on('SIGINT', () => shutdown('SIGINT'))
}

main().catch((error) => {
  console.error('[orpheus-home] failed to start:', error)
  process.exit(1)
})
