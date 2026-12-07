export function cn(...values: Array<string | false | null | undefined>): string {
  return values.filter(Boolean).join(' ')
}

const timeFormatter = new Intl.DateTimeFormat('ru-RU', {
  hour: '2-digit',
  minute: '2-digit',
})

const timeWithSecondsFormatter = new Intl.DateTimeFormat('ru-RU', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
})

const dateFormatter = new Intl.DateTimeFormat('ru-RU', {
  weekday: 'short',
  day: '2-digit',
  month: 'short',
})

const longDateFormatter = new Intl.DateTimeFormat('ru-RU', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
})

export function formatTime(date: Date, seconds = false): string {
  return (seconds ? timeWithSecondsFormatter : timeFormatter).format(date)
}

export function formatDate(date: Date): string {
  return dateFormatter.format(date).replace(',', ' ·')
}

export function formatLongDate(date: Date): string {
  return longDateFormatter.format(date)
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 Б'
  const units = ['Б', 'КБ', 'МБ', 'ГБ']
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1)
  const value = bytes / 1024 ** index
  return `${value >= 10 || index === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[index]}`
}

export function formatRelative(iso: string | null): string {
  if (!iso) return 'ещё не проверялось'
  const timestamp = Date.parse(iso)
  if (Number.isNaN(timestamp)) return 'неизвестно'
  const delta = Math.round((timestamp - Date.now()) / 1000)
  const formatter = new Intl.RelativeTimeFormat('ru', { numeric: 'auto' })
  const abs = Math.abs(delta)
  if (abs < 60) return formatter.format(delta, 'second')
  if (abs < 3600) return formatter.format(Math.round(delta / 60), 'minute')
  if (abs < 86400) return formatter.format(Math.round(delta / 3600), 'hour')
  return formatter.format(Math.round(delta / 86400), 'day')
}

export function pluralRu(count: number, forms: [string, string, string]): string {
  const abs = Math.abs(count) % 100
  const last = abs % 10
  if (abs > 10 && abs < 20) return forms[2]
  if (last > 1 && last < 5) return forms[1]
  if (last === 1) return forms[0]
  return forms[2]
}

export function serviceCountLabel(count: number): string {
  return `${count} ${pluralRu(count, ['сервис', 'сервиса', 'сервисов'])}`
}

export function categoryCountLabel(count: number): string {
  return `${count} ${pluralRu(count, ['категория', 'категории', 'категорий'])}`
}

export function safeHostname(url: string): string {
  try {
    const parsed = new URL(url, window.location.origin)
    return parsed.host || parsed.pathname
  } catch {
    return url
  }
}

export function initials(value: string): string {
  return Array.from(value.trim()).slice(0, 2).join('').toUpperCase()
}
