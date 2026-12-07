import { cn } from '../../lib/format'

export function Logo({ size = 30, className }: { size?: number; className?: string }) {
  return (
    <svg
      className={cn('logo-mark', className)}
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M25.5 7.5A12 12 0 1 0 27.8 20"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
      />
      <path
        d="M11 9.8v12.4M16 8.4v15.2M21 9.8v12.4"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinecap="round"
        opacity=".52"
      />
      <path
        d="M8.8 22.4c4.3 2.6 10.1 2.6 14.4 0"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
      />
      <circle cx="27.8" cy="20" r="2.2" fill="var(--accent-2)" />
    </svg>
  )
}
