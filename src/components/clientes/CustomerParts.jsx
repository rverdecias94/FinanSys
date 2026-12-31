/* eslint-disable react/prop-types */
import { MessageCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { moneyEntries } from '@/utils/customers'
import { formatCatalogPrice } from '@/utils/publicCatalog'

const STATUS = {
  lost: { label: 'Dejó de venir', className: 'border-warning/40 bg-warning/10' },
  new: { label: 'Nuevo', className: 'border-primary/40 bg-primary/10' },
}

export function StatusBadge({ code }) {
  const s = STATUS[code]
  if (!s) return null
  return (
    <span className={cn('inline-flex shrink-0 items-center whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium text-foreground', s.className)}>
      {s.label}
    </span>
  )
}

/** Un importe por moneda, uno al lado del otro: nunca se suman. */
export function MoneyList({ totals, first, className, itemClassName = 'text-success' }) {
  return (
    <span className={cn('flex flex-wrap gap-x-3 gap-y-0.5 tabular-nums', className)}>
      {moneyEntries(totals, first).map((e) => (
        <span key={e.currency} className={cn('whitespace-nowrap font-semibold', itemClassName)}>
          {formatCatalogPrice(e.amount, e.currency)}
        </span>
      ))}
    </span>
  )
}

/** Abre WhatsApp con el mensaje escrito; lo envía la persona. */
export function WhatsappButton({ url, className }) {
  if (!url) {
    return (
      <Button type="button" variant="outline" size="sm" disabled className={cn('gap-1.5', className)}>
        <MessageCircle className="h-4 w-4" aria-hidden="true" />
        Falta su teléfono
      </Button>
    )
  }
  return (
    <Button variant="outline" size="sm" className={cn('gap-1.5', className)} asChild>
      <a href={url} target="_blank" rel="noopener noreferrer">
        <MessageCircle className="h-4 w-4 text-primary" aria-hidden="true" />
        WhatsApp
      </a>
    </Button>
  )
}
