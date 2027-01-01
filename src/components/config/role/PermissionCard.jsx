/* eslint-disable react/prop-types */
import { Check } from 'lucide-react'
import { cn } from '@/lib/utils'

/**
 * Permiso como tarjeta-botón grande: una etiqueta que envuelve un checkbox nativo (sr-only),
 * así el teclado y los lectores de pantalla lo tratan como un checkbox de verdad.
 * Seleccionado y no seleccionado se distinguen por forma, no solo por color:
 * círculo relleno con check + borde de 2 px + texto más fuerte, frente a círculo vacío y texto atenuado.
 */
export function PermissionCard({ id, label, selected, disabled = false, onChange }) {
  return (
    <label
      htmlFor={id}
      data-selected={selected ? 'true' : 'false'}
      className={cn(
        'relative flex min-h-14 items-center gap-3 rounded-xl border-2 px-3.5 py-3 text-sm leading-snug',
        'transition-colors duration-150 motion-reduce:transition-none',
        'has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring has-[:focus-visible]:ring-offset-2 has-[:focus-visible]:ring-offset-background',
        disabled ? 'cursor-default' : 'cursor-pointer',
        selected
          ? 'border-primary bg-primary/10 font-semibold text-foreground'
          : 'border-border bg-card font-normal text-muted-foreground',
        !selected && !disabled && 'hover:border-foreground/30 hover:text-foreground',
      )}
    >
      <input
        id={id}
        type="checkbox"
        className="peer sr-only"
        checked={selected}
        disabled={disabled}
        onChange={() => onChange?.()}
      />
      <span
        aria-hidden="true"
        className={cn(
          'flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 transition-colors duration-150 motion-reduce:transition-none',
          selected
            ? 'border-primary bg-primary text-primary-foreground'
            : 'border-muted-foreground/50 bg-transparent',
        )}
      >
        {selected && (
          <Check
            className="h-3.5 w-3.5 motion-safe:animate-in motion-safe:zoom-in-50 motion-safe:duration-150"
            strokeWidth={3.25}
          />
        )}
      </span>
      <span className="min-w-0 flex-1">{label}</span>
    </label>
  )
}
