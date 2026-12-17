import { cn } from '@/lib/utils'
import { CU_PREFIX, localDigits } from '@/utils/phoneCu'

/**
 * Teléfono cubano: prefijo +53 fijo y 8 dígitos. `value`/`onChange` manejan solo los 8 dígitos
 * locales (guardar con `toStoredPhone`).
 */
export default function PhoneCuInput({
  id, value, onChange, required, invalid, placeholder = '55555555',
  className, wrapperClassName, wrapperStyle, prefixClassName, ...rest
}) {
  return (
    <div
      className={cn(
        'flex h-10 min-w-0 items-center overflow-hidden rounded-md border focus-within:ring-1 focus-within:ring-ring',
        invalid && 'border-destructive',
        wrapperClassName,
      )}
      style={wrapperStyle}
    >
      <span className={cn('flex h-full shrink-0 items-center border-r bg-muted/50 px-3 text-sm text-muted-foreground', prefixClassName)}>
        {CU_PREFIX}
      </span>
      <input
        id={id}
        type="tel"
        inputMode="numeric"
        autoComplete="tel-national"
        placeholder={placeholder}
        required={required}
        aria-invalid={invalid || undefined}
        value={value}
        onChange={(e) => onChange(localDigits(e.target.value))}
        className={cn('h-full min-w-0 flex-1 bg-transparent px-3 text-sm outline-none placeholder:text-muted-foreground', className)}
        {...rest}
      />
    </div>
  )
}
