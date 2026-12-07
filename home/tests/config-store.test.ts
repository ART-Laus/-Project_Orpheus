import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createSeedConfig } from '../shared/defaults'
import { BackupNotFoundError, ConfigConflictError, ConfigStore } from '../server/config-store'

let dataDir: string
let store: ConfigStore

beforeEach(async () => {
  dataDir = await mkdtemp(path.join(tmpdir(), 'orpheus-store-'))
  store = new ConfigStore(dataDir)
  await store.init()
})

afterEach(async () => {
  await rm(dataDir, { recursive: true, force: true })
})

describe('ConfigStore', () => {
  it('seeds the config on first init and writes it to disk', async () => {
    const config = store.getConfig()
    expect(config.apps.length).toBeGreaterThan(0)
    expect(config.revision).toBe(1)
    const raw = JSON.parse(await readFile(path.join(dataDir, 'config.json'), 'utf8'))
    expect(raw.version).toBe(1)
  })

  it('persists config between instances', async () => {
    const next = store.getConfig()
    next.categories[0]!.name = 'Персистентность'
    await store.replace(next, next.revision)

    const reloaded = new ConfigStore(dataDir)
    await reloaded.init()
    expect(reloaded.getConfig().categories[0]!.name).toBe('Персистентность')
  })

  it('increments the revision on replace', async () => {
    const current = store.getConfig()
    const saved = await store.replace(current, current.revision)
    expect(saved.revision).toBe(2)
    expect(store.getRevision()).toBe(2)
  })

  it('rejects a stale expected revision', async () => {
    const current = store.getConfig()
    await store.replace(current, current.revision)
    await expect(store.replace(current, 1)).rejects.toBeInstanceOf(ConfigConflictError)
    try {
      await store.replace(current, 1)
    } catch (error) {
      expect((error as ConfigConflictError).currentRevision).toBe(2)
    }
  })

  it('forces a replace without an expected revision', async () => {
    const current = store.getConfig()
    const first = await store.replace(current, current.revision)
    const forced = await store.replace({ ...first, categories: first.categories.slice(0, 1) }, undefined, true)
    expect(forced.revision).toBe(3)
    expect(forced.categories).toHaveLength(1)
  })

  it('serialises concurrent writes safely', async () => {
    const current = store.getConfig()
    const results = await Promise.allSettled([
      store.replace(current, current.revision),
      store.replace(current, current.revision),
    ])
    const fulfilled = results.filter((result) => result.status === 'fulfilled')
    const rejected = results.filter((result) => result.status === 'rejected')
    expect(fulfilled).toHaveLength(1)
    expect(rejected).toHaveLength(1)
    expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(ConfigConflictError)
    expect(store.getRevision()).toBe(2)
  })

  it('creates, lists, reads, restores and deletes backups', async () => {
    const before = store.getConfig()
    const backup = await store.createBackup()
    expect(backup.name).toMatch(/^config-.*\.json$/)

    const list = await store.listBackups()
    expect(list.map((item) => item.name)).toContain(backup.name)

    const changed = { ...before, categories: before.categories.slice(0, 1) }
    await store.replace(changed, before.revision)

    const read = await store.readBackup(backup.name)
    expect(read.categories).toHaveLength(before.categories.length)

    const restored = await store.restoreBackup(backup.name)
    expect(restored.categories).toHaveLength(before.categories.length)
    // restore takes a safety backup of the current state first
    expect((await store.listBackups()).length).toBeGreaterThanOrEqual(2)

    await store.deleteBackup(backup.name)
    expect((await store.listBackups()).map((item) => item.name)).not.toContain(backup.name)
  })

  it('rejects path traversal in backup names', async () => {
    await expect(store.readBackup('../auth.json')).rejects.toBeInstanceOf(BackupNotFoundError)
    await expect(store.deleteBackup('..%2fconfig.json')).rejects.toBeInstanceOf(BackupNotFoundError)
    await expect(store.readBackup('config.json')).rejects.toBeInstanceOf(BackupNotFoundError)
  })

  it('exports pretty-printed JSON', () => {
    const exported = store.exportJson()
    expect(exported.endsWith('\n')).toBe(true)
    expect(JSON.parse(exported).version).toBe(1)
  })

  it('recovers from a corrupt config file', async () => {
    const configPath = path.join(dataDir, 'config.json')
    await rm(configPath, { force: true })
    const { writeFile } = await import('node:fs/promises')
    await writeFile(configPath, '{ not json', 'utf8')

    const recovered = new ConfigStore(dataDir)
    await recovered.init()
    expect(recovered.getConfig().apps).toEqual(createSeedConfig().apps)
  })
})
