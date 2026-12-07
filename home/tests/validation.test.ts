import { describe, expect, it } from 'vitest'
import { createSeedConfig } from '../shared/defaults'
import {
  LIMITS,
  isValidIconName,
  normalizeHex,
  parseConfig,
  parseSettings,
  validateLinkUrl,
} from '../shared/validation'

describe('normalizeHex', () => {
  it('normalises short and long hex values', () => {
    expect(normalizeHex('#abc')).toBe('#AABBCC')
    expect(normalizeHex('66ff99')).toBe('#66FF99')
    expect(normalizeHex(' #C4A0FF ')).toBe('#C4A0FF')
  })

  it('rejects non-hex values', () => {
    expect(normalizeHex('')).toBeNull()
    expect(normalizeHex(null)).toBeNull()
    expect(normalizeHex('red')).toBeNull()
    expect(normalizeHex('#12345')).toBeNull()
    expect(normalizeHex(42)).toBeNull()
  })
})

describe('isValidIconName', () => {
  it('accepts catalog names and rejects unknown ones', () => {
    expect(isValidIconName('Sparkles')).toBe(true)
    expect(isValidIconName('DoesNotExist')).toBe(false)
    expect(isValidIconName(undefined)).toBe(false)
  })
})

describe('validateLinkUrl', () => {
  it('accepts http(s) and root-relative links', () => {
    expect(validateLinkUrl('https://example.com/app')).toBeNull()
    expect(validateLinkUrl('http://192.168.1.10:8080/')).toBeNull()
    expect(validateLinkUrl('/music/navidrome/')).toBeNull()
  })

  it('treats an empty link according to `required`', () => {
    expect(validateLinkUrl('')).toBeNull()
    expect(validateLinkUrl('   ', { required: true })).toBe('укажите URL')
  })

  it('rejects unsafe protocols, credentials and malformed links', () => {
    expect(validateLinkUrl('javascript:alert(1)')).toMatch(/http и https/)
    expect(validateLinkUrl('data:text/html,hi')).toMatch(/http и https/)
    expect(validateLinkUrl('ftp://example.com')).toMatch(/http и https/)
    expect(validateLinkUrl('//evil.example')).toMatch(/протокол-относительные/)
    expect(validateLinkUrl('https://user:pass@example.com')).toMatch(/логин или пароль/)
    expect(validateLinkUrl('https://exam ple.com')).toMatch(/пробелы/)
    expect(validateLinkUrl('not a url')).toMatch(/пробелы/)
  })

  it('rejects relative links when they are not allowed', () => {
    expect(validateLinkUrl('/local', { allowRelative: false })).toMatch(/абсолютный/)
  })

  it('rejects links over the length limit', () => {
    expect(validateLinkUrl(`https://example.com/${'a'.repeat(LIMITS.maxUrl)}`)).toMatch(/длиннее/)
  })
})

describe('parseSettings', () => {
  it('returns defaults for missing sections', () => {
    const result = parseSettings(undefined)
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.value.appearance.theme).toBe('verdant')
      expect(result.value.layout.columns).toBe('auto')
    }
  })

  it('keeps valid values and normalises columns', () => {
    const result = parseSettings({
      appearance: { theme: 'amethyst', radius: 22, animations: false, background: 'grid' },
      layout: { columns: 4, contentWidth: 'narrow' },
      status: { enabled: false, intervalSec: 120 },
    })
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.value.appearance.theme).toBe('amethyst')
      expect(result.value.appearance.radius).toBe(22)
      expect(result.value.appearance.animations).toBe(false)
      expect(result.value.layout.columns).toBe(4)
      expect(result.value.status.intervalSec).toBe(120)
    }
  })

  it('reports out-of-range and unknown values', () => {
    const result = parseSettings({
      appearance: { theme: 'neon', radius: 99 },
      layout: { columns: 9 },
      status: { intervalSec: 5, timeoutMs: 99999 },
    })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.errors.length).toBeGreaterThanOrEqual(5)
    }
  })
})

describe('parseConfig', () => {
  it('round-trips the seed catalogue', () => {
    const seed = createSeedConfig()
    const result = parseConfig(seed)
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.value.apps).toHaveLength(seed.apps.length)
      expect(result.value.categories).toHaveLength(seed.categories.length)
      expect(result.value.categories[0]?.name).toBe('Музыка')
      expect(result.value.settings.appearance.theme).toBe('verdant')
    }
  })

  it('rejects non-objects and missing arrays', () => {
    expect(parseConfig(null).ok).toBe(false)
    expect(parseConfig({ apps: [] }).ok).toBe(false)
    const result = parseConfig({ categories: [], apps: [] })
    expect(result.ok).toBe(true)
  })

  it('rejects apps that point at unknown categories', () => {
    const seed = createSeedConfig()
    const broken = structuredClone(seed)
    broken.apps[0]!.categoryId = 'missing-category'
    const result = parseConfig(broken)
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.errors.join(' ')).toMatch(/категори/i)
    }
  })

  it('rejects duplicate category names and app ids', () => {
    const seed = createSeedConfig()
    const duplicateCategory = structuredClone(seed)
    duplicateCategory.categories.push({ ...duplicateCategory.categories[0]!, id: 'cat-copy' })
    expect(parseConfig(duplicateCategory).ok).toBe(false)

    const duplicateApp = structuredClone(seed)
    duplicateApp.apps.push({ ...duplicateApp.apps[0]! })
    expect(parseConfig(duplicateApp).ok).toBe(false)
  })

  it('rejects javascript URLs inside apps', () => {
    const seed = createSeedConfig()
    const broken = structuredClone(seed)
    broken.apps[0]!.url = 'javascript:alert(1)'
    const result = parseConfig(broken)
    expect(result.ok).toBe(false)
  })

  it('accepts safe image icons and rejects SVG with scripts', () => {
    const seed = createSeedConfig()
    const withPng = structuredClone(seed)
    withPng.apps[0]!.icon = { kind: 'image', src: 'data:image/png;base64,iVBORw0KGgo=' }
    expect(parseConfig(withPng).ok).toBe(true)

    const payload = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>').toString('base64')
    const withSvg = structuredClone(seed)
    withSvg.apps[0]!.icon = { kind: 'image', src: `data:image/svg+xml;base64,${payload}` }
    const result = parseConfig(withSvg)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.errors.join(' ')).toMatch(/небезопасные/)
  })

  it('rejects image icons pointing at non-http sources', () => {
    const seed = createSeedConfig()
    const broken = structuredClone(seed)
    broken.apps[0]!.icon = { kind: 'image', src: 'file:///etc/passwd' }
    expect(parseConfig(broken).ok).toBe(false)
  })

  it('truncates letter icons to two characters', () => {
    const seed = createSeedConfig()
    const next = structuredClone(seed)
    next.apps[0]!.icon = { kind: 'letter', text: 'abcd' }
    const result = parseConfig(next)
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.value.apps[0]!.icon).toEqual({ kind: 'letter', text: 'AB' })
  })
})
