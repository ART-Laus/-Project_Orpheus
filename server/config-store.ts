import {
  chmod,
  copyFile,
  mkdir,
  open,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises'
import path from 'node:path'
import { createSeedConfig } from '../shared/defaults'
import { parseConfig } from '../shared/validation'
import type { BackupInfo, Config } from '../shared/types'

export class ConfigConflictError extends Error {
  readonly currentRevision: number
  constructor(currentRevision: number) {
    super('Config revision conflict')
    this.name = 'ConfigConflictError'
    this.currentRevision = currentRevision
  }
}

export class BackupNotFoundError extends Error {
  constructor() {
    super('Backup not found')
    this.name = 'BackupNotFoundError'
  }
}

const BACKUP_NAME_RE = /^config-[0-9TZ:.-]+\.json$/i

function timestampForFile(date = new Date()): string {
  return date.toISOString().replace(/[:.]/g, '-')
}

export class ConfigStore {
  private readonly dataDir: string
  private readonly configPath: string
  private readonly backupDir: string
  private config: Config = createSeedConfig()
  private ready = false
  private queue: Promise<unknown> = Promise.resolve()

  constructor(dataDir: string) {
    this.dataDir = path.resolve(dataDir)
    this.configPath = path.join(this.dataDir, 'config.json')
    this.backupDir = path.join(this.dataDir, 'backups')
  }

  get paths(): { dataDir: string; configPath: string; backupDir: string } {
    return { dataDir: this.dataDir, configPath: this.configPath, backupDir: this.backupDir }
  }

  async init(): Promise<void> {
    await mkdir(this.dataDir, { recursive: true, mode: 0o700 })
    await chmod(this.dataDir, 0o700).catch(() => undefined)
    await mkdir(this.backupDir, { recursive: true, mode: 0o700 })

    if (!(await this.exists(this.configPath))) {
      this.config = createSeedConfig()
      await this.writeConfig(this.config)
    } else {
      await this.loadConfig()
    }
    this.ready = true
  }

  private async exists(filePath: string): Promise<boolean> {
    try {
      await stat(filePath)
      return true
    } catch {
      return false
    }
  }

  private async loadConfig(): Promise<void> {
    let raw: string
    try {
      raw = await readFile(this.configPath, 'utf8')
    } catch (error) {
      throw new Error(`Не удалось прочитать ${this.configPath}: ${(error as Error).message}`)
    }

    try {
      const parsed = JSON.parse(raw) as unknown
      const result = parseConfig(parsed)
      if (!result.ok) throw new Error(result.errors.join('; '))
      this.config = result.value
      if (this.config.revision < 1) {
        this.config = { ...this.config, revision: 1 }
        await this.writeConfig(this.config)
      }
    } catch (error) {
      const corruptPath = path.join(this.dataDir, `config.corrupt-${timestampForFile()}.json`)
      await copyFile(this.configPath, corruptPath).catch(() => undefined)
      console.error(
        `[orpheus-home] config.json is invalid (${(error as Error).message}). ` +
          `The original was moved to ${path.basename(corruptPath)}; starting from the seed catalogue.`,
      )
      this.config = createSeedConfig()
      await this.writeConfig(this.config)
    }
  }

  getConfig(): Config {
    this.assertReady()
    return structuredClone(this.config)
  }

  getRevision(): number {
    this.assertReady()
    return this.config.revision
  }

  async replace(next: Config, expectedRevision?: number, force = false): Promise<Config> {
    return this.runExclusive(async () => {
      this.assertReady()
      if (!force && expectedRevision !== undefined && expectedRevision !== this.config.revision) {
        throw new ConfigConflictError(this.config.revision)
      }
      const stored: Config = {
        ...next,
        version: 1,
        revision: this.config.revision + 1,
        updatedAt: new Date().toISOString(),
      }
      await this.writeConfig(stored)
      this.config = stored
      return structuredClone(stored)
    })
  }

  async createBackup(): Promise<BackupInfo> {
    return this.runExclusive(async () => {
      this.assertReady()
      const name = `config-${timestampForFile()}.json`
      const destination = path.join(this.backupDir, name)
      await writeFile(destination, `${JSON.stringify(this.config, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
      const info = await stat(destination)
      return { name, size: info.size, createdAt: info.mtime.toISOString() }
    })
  }

  async listBackups(): Promise<BackupInfo[]> {
    await mkdir(this.backupDir, { recursive: true, mode: 0o700 })
    const entries = await readdir(this.backupDir, { withFileTypes: true })
    const backups: BackupInfo[] = []
    for (const entry of entries) {
      if (!entry.isFile() || !BACKUP_NAME_RE.test(entry.name)) continue
      const info = await stat(path.join(this.backupDir, entry.name))
      backups.push({ name: entry.name, size: info.size, createdAt: info.mtime.toISOString() })
    }
    return backups.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }

  async readBackup(name: string): Promise<Config> {
    const filePath = this.resolveBackup(name)
    const raw = await readFile(filePath, 'utf8')
    const parsed = JSON.parse(raw) as unknown
    const result = parseConfig(parsed)
    if (!result.ok) throw new Error(`Повреждённая резервная копия: ${result.errors.join('; ')}`)
    return result.value
  }

  async restoreBackup(name: string): Promise<Config> {
    const backup = await this.readBackup(name)
    await this.createBackup()
    return this.replace(backup, undefined, true)
  }

  async deleteBackup(name: string): Promise<void> {
    const filePath = this.resolveBackup(name)
    try {
      await rm(filePath, { force: false })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new BackupNotFoundError()
      throw error
    }
  }

  exportJson(): string {
    this.assertReady()
    return `${JSON.stringify(this.config, null, 2)}\n`
  }

  private resolveBackup(name: string): string {
    if (!BACKUP_NAME_RE.test(name) || path.basename(name) !== name) {
      throw new BackupNotFoundError()
    }
    const filePath = path.join(this.backupDir, name)
    if (!filePath.startsWith(`${this.backupDir}${path.sep}`)) throw new BackupNotFoundError()
    return filePath
  }

  private async writeConfig(config: Config): Promise<void> {
    await mkdir(this.dataDir, { recursive: true, mode: 0o700 })
    const tmpPath = `${this.configPath}.tmp-${process.pid}-${Date.now()}`
    const payload = `${JSON.stringify(config, null, 2)}\n`
    const handle = await open(tmpPath, 'w', 0o600)
    try {
      await handle.writeFile(payload, 'utf8')
      await handle.sync()
    } finally {
      await handle.close()
    }
    await copyFile(this.configPath, `${this.configPath}.bak`).catch(() => undefined)
    await rename(tmpPath, this.configPath)
    await chmod(this.configPath, 0o600).catch(() => undefined)
  }

  private runExclusive<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task)
    this.queue = run.catch(() => undefined)
    return run
  }

  private assertReady(): void {
    if (!this.ready) throw new Error('ConfigStore is not initialised')
  }
}
