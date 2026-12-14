import { useEffect, useState } from 'react'
import { Minus, Plus } from 'lucide-react'
import { cn } from '@/lib/utils'
import { stepWeight } from '@/utils/storeStock'

// Cantidad por peso (kg, lb, litro) de la tienda pública: −/+ de medio en medio y la cantidad
// editable a mano («0,730»). Se confirma al salir del campo o con Enter; un valor no válido vuelve
// al anterior, 0 quita el producto y nunca pasa de lo disponible. Usa las clases del tema de la tienda.
export default function WeightStepper({ quantity, max, onChange, size = 'md', ariaName, unit, className }) {
  const dim = size === 'sm' ? 'h-8 w-8' : 'h-9 w-9'
  const [text, setText] = useState(String(quantity))
  useEffect(() => { setText(String(quantity)) }, [quantity])

  const commit = () => {
    const t = text.trim().replace(',', '.')
    if (!/^\d{1,3}(\.\d{1,3})?$/.test(t)) { setText(String(quantity)); return }
    const next = Math.min(Number(t), max)
    if (next === quantity) { setText(String(quantity)); return }
    onChange(next)
  }

  return (
    // keydown no sube: la tarjeta del producto abre el detalle con Enter y no debe abrirse al confirmar la cantidad.
    <div className={cn('flex items-center gap-1', className)} onKeyDown={(e) => e.stopPropagation()}>
      <button
        type="button"
        className={cn('tienda-btn-outline flex shrink-0 items-center justify-center', dim)}
        aria-label={`Quitar medio ${unit} de ${ariaName}`}
        onClick={() => onChange(stepWeight(quantity, -1, max))}
      >
        <Minus className="h-4 w-4" aria-hidden="true" />
      </button>
      <div className="relative min-w-0 flex-1">
        <input
          type="text"
          inputMode="decimal"
          autoComplete="off"
          aria-label={`Cantidad de ${ariaName} en ${unit}`}
          className={cn(
            'tienda-ink w-full rounded-lg border bg-white pl-1 pr-7 text-center text-sm font-semibold tabular-nums outline-none',
            size === 'sm' ? 'h-8' : 'h-9',
          )}
          style={{ borderColor: 'var(--store-border)' }}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onFocus={(e) => e.target.select()}
          onBlur={commit}
          onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
        />
        <span className="tienda-muted pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 text-[11px]">{unit}</span>
      </div>
      <button
        type="button"
        className={cn('tienda-btn-outline flex shrink-0 items-center justify-center disabled:cursor-not-allowed disabled:opacity-40', dim)}
        aria-label={quantity >= max ? `Máximo disponible de ${ariaName}` : `Añadir medio ${unit} de ${ariaName}`}
        disabled={quantity >= max}
        onClick={() => onChange(stepWeight(quantity, 1, max))}
      >
        <Plus className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  )
}
