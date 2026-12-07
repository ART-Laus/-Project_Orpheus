import { describe, expect, it } from 'vitest'
import { createSeedConfig } from '../shared/defaults'
import { normalizeSearchText, searchConfig, splitHighlight } from '../shared/search'

describe('normalizeSearchText', () => {
  it('lowercases, folds ё and strips diacritics', () => {
    expect(normalizeSearchText('  Ёлка  ')).toBe('елка')
    expect(normalizeSearchText('Café')).toBe('cafe')
    expect(normalizeSearchText('NAVIDROME')).toBe('navidrome')
  })
})

describe('searchConfig', () => {
  const config = createSeedConfig()

  it('returns everything ordered by pinned and category for an empty query', () => {
    const hits = searchConfig(config, '   ')
    expect(hits).toHaveLength(config.apps.length)
    expect(hits[0]?.app.pinned).toBe(true)
  })

  it('matches names, descriptions and category names', () => {
    expect(searchConfig(config, 'navi').map((hit) => hit.app.id)).toContain('app-navidrome')
    expect(searchConfig(config, 'музык').map((hit) => hit.app.id)).toContain('app-tagr')
    expect(searchConfig(config, 'синхрон').map((hit) => hit.app.id)).toContain('app-nextcloud')
  })

  it('requires every token to match', () => {
    const hits = searchConfig(config, 'фото immich')
    expect(hits.length).toBeGreaterThan(0)
    expect(hits.every((hit) => hit.app.id === 'app-immich' || hit.category.id === 'cat-photos')).toBe(true)
    expect(searchConfig(config, 'navidrome zzzz')).toHaveLength(0)
  })

  it('respects disabled fields', () => {
    expect(searchConfig(config, 'синхрон', { descriptions: false })).toHaveLength(0)
    expect(searchConfig(config, 'фото', { categories: false }).map((hit) => hit.app.id)).not.toContain('app-navidrome')
  })

  it('ranks exact name matches above partial ones', () => {
    const hits = searchConfig(config, 'navidrome')
    expect(hits[0]?.app.id).toBe('app-navidrome')
  })

  it('applies the limit', () => {
    expect(searchConfig(config, '', { limit: 2 })).toHaveLength(2)
  })

  it('skips apps whose category no longer exists', () => {
    const orphaned = structuredClone(config)
    orphaned.categories = orphaned.categories.filter((category) => category.id !== 'cat-music')
    const hits = searchConfig(orphaned, '')
    expect(hits.some((hit) => hit.app.categoryId === 'cat-music')).toBe(false)
  })
})

describe('splitHighlight', () => {
  it('returns the whole text without a query', () => {
    expect(splitHighlight('Navidrome', '')).toEqual([{ text: 'Navidrome', match: false }])
  })

  it('marks matching fragments case-insensitively', () => {
    const parts = splitHighlight('Navidrome Music', 'navi')
    expect(parts).toEqual([
      { text: 'Navi', match: true },
      { text: 'drome Music', match: false },
    ])
  })

  it('handles regex metacharacters safely', () => {
    const parts = splitHighlight('a+b (test)', 'a+b')
    expect(parts[0]).toEqual({ text: 'a+b', match: true })
  })
})
