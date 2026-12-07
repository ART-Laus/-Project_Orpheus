import type { AppStatus, HealthState } from '../../../shared/types'
import { cn, formatRelative } from '../../lib/format'

const LABELS: Record<HealthState, string> = {
  online: 'В сети',
  offline: 'Не отвечает',
  unknown: 'Неизвестно',
}

export function StatusDot({
  status,
  enabled,
  withLabel = false,
  className,
}: {
  status?: AppStatus
  enabled?: boolean
  withLabel?: boolean
  className?: string
}) {
  const state: HealthState = status?.state ?? 'unknown'
  const title = !enabled
    ? 'Проверка доступности выключена'
    : status
      ? `${LABELS[state]}${status.latencyMs !== null ? ` · ${status.latencyMs} мс` : ''} · ${formatRelative(status.checkedAt)}${status.detail ? ` · ${status.detail}` : ''}`
      : 'Статус ещё не получен'

  return (
    <span
      className={cn('status-dot-wrap', `status-${state}`, className)}
      title={title}
      data-state={state}
    >
      <span className="status-dot" aria-hidden="true" />
      {withLabel ? <span className="status-label">{LABELS[state]}</span> : null}
      <span className="sr-only">{title}</span>
    </span>
  )
}
