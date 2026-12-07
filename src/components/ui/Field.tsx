import type { CSSProperties, InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react'
import { useId } from 'react'
import { cn } from '../../lib/format'

interface FieldProps {
  label: ReactNode
  htmlFor?: string
  hint?: ReactNode
  error?: ReactNode
  children: ReactNode
  className?: string
  optional?: boolean
}

export function Field({ label, htmlFor, hint, error, children, className, optional }: FieldProps) {
  return (
    <div className={cn('field', className)}>
      <label className="field-label" htmlFor={htmlFor}>
        <span>{label}</span>
        {optional ? <span className="field-optional">необязательно</span> : null}
      </label>
      {children}
      {error ? <div className="field-error" role="alert">{error}</div> : hint ? <div className="field-hint">{hint}</div> : null}
    </div>
  )
}

interface TextInputProps extends InputHTMLAttributes<HTMLInputElement> {
  invalid?: boolean
}

export function TextInput({ className, invalid, ...props }: TextInputProps) {
  return <input className={cn('input', invalid && 'input-invalid', className)} {...props} />
}

interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  invalid?: boolean
}

export function Textarea({ className, invalid, ...props }: TextareaProps) {
  return <textarea className={cn('input textarea', invalid && 'input-invalid', className)} {...props} />
}

interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  invalid?: boolean
}

export function Select({ className, invalid, children, ...props }: SelectProps) {
  return (
    <select className={cn('input select', invalid && 'input-invalid', className)} {...props}>
      {children}
    </select>
  )
}

interface ToggleProps {
  checked: boolean
  onChange: (checked: boolean) => void
  label: ReactNode
  description?: ReactNode
  disabled?: boolean
  id?: string
}

export function Toggle({ checked, onChange, label, description, disabled, id }: ToggleProps) {
  const generatedId = useId()
  const toggleId = id || generatedId
  return (
    <div className={cn('toggle-row', disabled && 'is-disabled')}>
      <div className="toggle-copy">
        <label htmlFor={toggleId} className="toggle-label">
          {label}
        </label>
        {description ? <div className="toggle-description">{description}</div> : null}
      </div>
      <button
        id={toggleId}
        type="button"
        role="switch"
        aria-checked={checked}
        className={cn('switch', checked && 'is-on')}
        onClick={() => onChange(!checked)}
        disabled={disabled}
      >
        <span className="switch-knob" />
      </button>
    </div>
  )
}

interface SegmentedOption<T extends string | number> {
  value: T
  label: ReactNode
  hint?: string
}

interface SegmentedProps<T extends string | number> {
  value: T
  onChange: (value: T) => void
  options: Array<SegmentedOption<T>>
  label?: string
  ariaLabel: string
}

export function Segmented<T extends string | number>({ value, onChange, options, label, ariaLabel }: SegmentedProps<T>) {
  return (
    <div className="segmented-field">
      {label ? <div className="field-label">{label}</div> : null}
      <div className="segmented" role="group" aria-label={ariaLabel}>
        {options.map((option) => (
          <button
            key={String(option.value)}
            type="button"
            className={cn('segmented-option', value === option.value && 'is-active')}
            onClick={() => onChange(option.value)}
            aria-pressed={value === option.value}
            title={option.hint}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  )
}

interface SliderProps {
  label: ReactNode
  value: number
  min: number
  max: number
  step?: number
  onChange: (value: number) => void
  format?: (value: number) => string
  hint?: ReactNode
}

export function Slider({ label, value, min, max, step = 1, onChange, format, hint }: SliderProps) {
  const id = useId()
  const percentage = ((value - min) / (max - min)) * 100
  return (
    <div className="slider-field">
      <div className="slider-heading">
        <label htmlFor={id} className="field-label">{label}</label>
        <span className="slider-value">{format ? format(value) : value}</span>
      </div>
      <input
        id={id}
        type="range"
        className="slider"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        style={{ '--slider-fill': `${percentage}%` } as CSSProperties}
      />
      {hint ? <div className="field-hint">{hint}</div> : null}
    </div>
  )
}

interface ColorFieldProps {
  label: ReactNode
  value: string | null
  onChange: (value: string | null) => void
  presets?: string[]
  hint?: ReactNode
}

export function ColorField({ label, value, onChange, presets = [], hint }: ColorFieldProps) {
  return (
    <div className="color-field">
      <div className="field-label">{label}</div>
      <div className="color-row">
        <button
          type="button"
          className={cn('color-auto', value === null && 'is-active')}
          onClick={() => onChange(null)}
        >
          <span className="color-auto-mark" />
          Авто
        </button>
        {presets.map((preset) => (
          <button
            key={preset}
            type="button"
            className={cn('color-swatch', value?.toUpperCase() === preset.toUpperCase() && 'is-active')}
            style={{ '--swatch': preset } as CSSProperties}
            onClick={() => onChange(preset)}
            aria-label={`Цвет ${preset}`}
          />
        ))}
        <label className="color-custom" title="Свой цвет">
          <input type="color" value={value ?? '#66FF99'} onChange={(event) => onChange(event.target.value.toUpperCase())} />
          <span style={{ '--swatch': value ?? '#66FF99' } as CSSProperties} />
        </label>
      </div>
      {hint ? <div className="field-hint">{hint}</div> : null}
    </div>
  )
}
