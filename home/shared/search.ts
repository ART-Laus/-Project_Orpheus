import type { AppEntry, Category, Config } from './types'

export interface SearchHit {
  app: AppEntry
  category: Category
  score: number
}

export interface SearchOptions {
  descriptions?: boolean
  categories?: boolean
  limit?: number
}

export function normalizeSearchText(value: string): string {
  return value
    .toLocaleLowerCase('ru')
    .replace(/ё/g, 'е')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
}

/**
 * Instant, dependency-free search over name, description and category.
 * Every whitespace-separated token must match at least one enabled field.
 */
export function searchConfig(config: Config, rawQuery: string, options: SearchOptions = {}): SearchHit[] {
  const { descriptions = true, categories = true, limit = 60 } = options
  const query = normalizeSearchText(rawQuery)
  const categoryMap = new Map(config.categories.map((category) => [category.id, category]))
  const hits: SearchHit[] = []

  for (const app of config.apps) {
    const category = categoryMap.get(app.categoryId)
    if (!category) continue
    if (!query) {
      hits.push({ app, category, score: app.pinned ? 1 : 0 })
      continue
    }

    const name = normalizeSearchText(app.name)
    const description = descriptions ? normalizeSearchText(app.description) : ''
    const categoryName = categories ? normalizeSearchText(category.name) : ''
    if (!name && !description && !categoryName) continue

    const tokens = query.split(/\s+/).filter(Boolean)
    let score = 0
    let matchedAll = true

    for (const token of tokens) {
      let tokenScore = 0
      if (name === token) tokenScore += 100
      else if (name.startsWith(token)) tokenScore += 70
      else if (name.includes(token)) tokenScore += 45

      if (categoryName === token) tokenScore += 18
      else if (categoryName.includes(token)) tokenScore += 12

      if (description.includes(token)) tokenScore += 6

      if (tokenScore === 0) {
        matchedAll = false
        break
      }
      score += tokenScore
    }

    if (!matchedAll) continue
    if (app.pinned) score += 3
    hits.push({ app, category, score })
  }

  if (!query) {
    const order = new Map(config.categories.map((category, index) => [category.id, index]))
    const appOrder = new Map(config.apps.map((app, index) => [app.id, index]))
    hits.sort((a, b) => {
      if (a.app.pinned !== b.app.pinned) return a.app.pinned ? -1 : 1
      const categoryDelta = (order.get(a.category.id) ?? 0) - (order.get(b.category.id) ?? 0)
      if (categoryDelta !== 0) return categoryDelta
      return (appOrder.get(a.app.id) ?? 0) - (appOrder.get(b.app.id) ?? 0)
    })
  } else {
    hits.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score
      return a.app.name.localeCompare(b.app.name, 'ru')
    })
  }

  return hits.slice(0, limit)
}

export function splitHighlight(text: string, query: string): Array<{ text: string; match: boolean }> {
  const trimmed = query.trim()
  if (!trimmed) return [{ text, match: false }]
  const rawTokens = trimmed.split(/\s+/).filter(Boolean)
  const tokens = rawTokens.map((token) => token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  if (tokens.length === 0) return [{ text, match: false }]
  const expression = new RegExp(`(${tokens.join('|')})`, 'gi')
  const matches = new Set(rawTokens.map((token) => token.toLocaleLowerCase('ru')))
  return text
    .split(expression)
    .filter((part) => part.length > 0)
    .map((part) => ({ text: part, match: matches.has(part.toLocaleLowerCase('ru')) }))
}
