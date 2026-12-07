import { useEffect, useState } from 'react'

export type Route = '/' | '/settings'

function readRoute(): Route {
  const raw = window.location.hash.replace(/^#/, '')
  if (raw.startsWith('/settings')) return '/settings'
  return '/'
}

export function navigate(route: Route): void {
  if (readRoute() === route) return
  window.location.hash = `#${route}`
}

export function useHashRoute(): Route {
  const [route, setRoute] = useState<Route>(readRoute)

  useEffect(() => {
    const onChange = () => setRoute(readRoute())
    window.addEventListener('hashchange', onChange)
    if (!window.location.hash) window.location.replace('#/')
    return () => window.removeEventListener('hashchange', onChange)
  }, [])

  return route
}
