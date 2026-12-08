import type { ButtonHTMLAttributes, ReactNode } from 'react'

export function Card({
  title,
  subtitle,
  action,
  children,
  className = '',
}: {
  title?: string
  subtitle?: string
  action?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section className={`card ${className}`}>
      {(title || action) && (
        <div className="card-head">
          <div>
            {title && <h2>{title}</h2>}
            {subtitle && <p>{subtitle}</p>}
          </div>
          {action}
        </div>
      )}
      {children}
    </section>
  )
}

export function Toggle({
  checked,
  onChange,
  title,
  description,
  disabled = false,
}: {
  checked: boolean
  onChange: (value: boolean) => void
  title: string
  description?: string
  disabled?: boolean
}) {
  return (
    <label className={`toggle${disabled ? ' is-disabled' : ''}`}>
      <span className="toggle-text">
        <strong>{title}</strong>
        {description && <span>{description}</span>}
      </span>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="switch" aria-hidden="true" />
    </label>
  )
}

export function Field({
  label,
  hint,
  children,
}: {
  label: string
  hint?: string
  children: ReactNode
}) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  )
}

export function Badge({
  tone = 'muted',
  children,
}: {
  tone?: 'muted' | 'ok' | 'warn' | 'danger' | 'accent'
  children: ReactNode
}) {
  return <span className={`badge badge-${tone}`}>{children}</span>
}

export function Button({
  variant = 'primary',
  className = '',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'ghost' | 'danger' | 'soft'
}) {
  return (
    <button
      {...props}
      className={`btn btn-${variant} ${className}`.trim()}
    />
  )
}

export function Notice({
  tone = 'info',
  children,
}: {
  tone?: 'info' | 'danger' | 'ok'
  children: ReactNode
}) {
  return <p className={`notice notice-${tone}`}>{children}</p>
}

export function Empty({ title, text }: { title: string; text?: string }) {
  return (
    <div className="empty">
      <span aria-hidden="true">✳</span>
      <strong>{title}</strong>
      {text && <p>{text}</p>}
    </div>
  )
}
