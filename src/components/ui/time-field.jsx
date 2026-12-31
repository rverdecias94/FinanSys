/* eslint-disable react/prop-types */
import * as React from 'react'
import { X } from 'lucide-react'
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select'
import { cn } from '@/lib/utils'
import { hourOptions, minuteOptions, splitTime, withHour } from '@/utils/timeOptions'

/**
 * Selector de hora (24 h) propio: dos listas, hora y minutos. Valor "HH:mm" o ''.
 * Sustituye a `<input type="time">`: su reloj lo dibuja Android y en teléfonos con
 * pantalla o letra grande corta los botones («Establecer») sin que la app pueda evitarlo.
 */
const TimeField = React.forwardRef(({
  id, value, onChange, min = '', clearable = false, disabled = false, label = 'Hora', className, ...props
}, ref) => {
  const { hour, minute } = splitTime(value)
  return (
    <div role="group" aria-label={label} className={cn('flex min-w-0 items-center gap-1.5', className)}>
      <Select value={hour} onValueChange={(h) => h && onChange(withHour(value, h, { min }))} disabled={disabled}>
        <SelectTrigger ref={ref} id={id} aria-label={`${label}: hora`} className="min-w-0 flex-1 tabular-nums" {...props}>
          <SelectValue placeholder="Hora" />
        </SelectTrigger>
        <SelectContent className="max-h-60 min-w-[5rem]">
          {hourOptions({ min }).map((h) => (
            <SelectItem key={h} value={h} className="tabular-nums coarse:min-h-11">{h}</SelectItem>
          ))}
        </SelectContent>
      </Select>
      <span aria-hidden="true" className="shrink-0 text-sm font-semibold text-muted-foreground">:</span>
      <Select value={minute} onValueChange={(m) => m && onChange(`${hour}:${m}`)} disabled={disabled || !hour}>
        <SelectTrigger aria-label={`${label}: minutos`} className="min-w-0 flex-1 tabular-nums">
          <SelectValue placeholder="Min" />
        </SelectTrigger>
        <SelectContent className="max-h-60 min-w-[5rem]">
          {minuteOptions(hour, { min, current: minute }).map((m) => (
            <SelectItem key={m} value={m} className="tabular-nums coarse:min-h-11">{m}</SelectItem>
          ))}
        </SelectContent>
      </Select>
      {clearable && hour && (
        <button
          type="button"
          onClick={() => onChange('')}
          disabled={disabled}
          aria-label="Quitar la hora"
          title="Quitar la hora"
          className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring coarse:h-11"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      )}
    </div>
  )
})
TimeField.displayName = 'TimeField'

export { TimeField }
