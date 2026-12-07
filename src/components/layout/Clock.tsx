import { useEffect, useState } from 'react'
import { formatDate, formatLongDate, formatTime } from '../../lib/format'

export function Clock({
  showDate = true,
  showSeconds = true,
  long = false,
}: {
  showDate?: boolean
  showSeconds?: boolean
  long?: boolean
}) {
  const [now, setNow] = useState(() => new Date())

  useEffect(() => {
    let timer = 0
    const tick = () => {
      setNow(new Date())
      const delay = 1000 - (Date.now() % 1000)
      timer = window.setTimeout(tick, delay)
    }
    tick()
    return () => window.clearTimeout(timer)
  }, [])

  return (
    <div className="clock" aria-live="off">
      {showDate ? (
        <span className="clock-date">{long ? formatLongDate(now) : formatDate(now)}</span>
      ) : null}
      <time className="clock-time" dateTime={now.toISOString()} title={formatLongDate(now)}>
        {formatTime(now, showSeconds)}
      </time>
    </div>
  )
}
