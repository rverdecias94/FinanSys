import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { formatQty, maxQty } from '@/utils/posTicket'
import { formatCatalogPrice } from '@/utils/publicCatalog'
import { stockUnitShort } from '@/utils/stockUnit'

const QUICK = [0.25, 0.5, 1, 2]

// Interpreta lo tecleado: acepta coma o punto («2,5»), hasta 3 decimales. null = no válido.
export function parseWeight(text) {
  const t = String(text ?? '').trim().replace(',', '.')
  if (!/^\d{1,6}(\.\d{1,3})?$/.test(t)) return null
  const n = Number(t)
  return n > 0 ? n : null
}

/**
 * Cantidad por peso o volumen (kg, lb, litro) de un producto del Mostrador.
 * `current` = cantidad ya en el ticket (0 si es nuevo): se fija, no se suma.
 */
export default function WeightDialog({ product, current = 0, onClose, onConfirm, onRemove }) {
  const [text, setText] = useState('')

  useEffect(() => {
    setText(product && current > 0 ? String(Number(current.toFixed(3))) : '')
  }, [product, current])

  if (!product) return null
  const max = maxQty(product)
  const unit = stockUnitShort(product.stock_unit)
  const qty = parseWeight(text)
  const tooMuch = qty !== null && qty > max
  const valid = qty !== null && !tooMuch
  const amount = valid ? Math.round((qty * Number(product.unit_price || 0) + Number.EPSILON) * 100) / 100 : null

  const submit = (e) => {
    e.preventDefault()
    if (valid) onConfirm(product, qty)
  }

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className="max-h-[92dvh] max-w-sm overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="break-words pr-6">{product.name}</DialogTitle>
          <DialogDescription>
            {formatCatalogPrice(product.unit_price, product.currency)} por {unit} · quedan {formatQty(max, product)}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={submit} className="space-y-4">
          <div className="grid grid-cols-4 gap-2">
            {QUICK.filter((q) => q <= max).map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => setText(String(q))}
                className={`h-11 rounded-lg border text-sm font-semibold tabular-nums transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${qty === q ? 'border-primary bg-primary/10 text-primary' : 'bg-background'}`}
              >
                {q}
              </button>
            ))}
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="weight-qty">Cantidad ({unit})</Label>
            <Input
              id="weight-qty"
              type="text"
              inputMode="decimal"
              autoFocus
              onFocus={(e) => e.target.select()}
              autoComplete="off"
              placeholder="Ej. 0.730"
              className="h-12 text-lg tabular-nums"
              value={text}
              onChange={(e) => setText(e.target.value)}
              aria-invalid={tooMuch || (text.trim() !== '' && qty === null)}
            />
            {tooMuch && (
              <p className="text-xs text-destructive">Solo quedan {formatQty(max, product)} para vender.</p>
            )}
            {!tooMuch && text.trim() !== '' && qty === null && (
              <p className="text-xs text-destructive">Escribe un número mayor que cero (hasta 3 decimales).</p>
            )}
          </div>

          <div className="flex min-h-12 items-baseline justify-between gap-3 rounded-xl bg-muted/40 px-3 py-2.5">
            <span className="text-sm text-muted-foreground">Importe</span>
            <span className="text-lg font-extrabold tabular-nums">
              {amount === null ? '—' : formatCatalogPrice(amount, product.currency)}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <Button type="button" variant="outline"  onClick={onClose}>Cancelar</Button>
            <Button type="submit"  disabled={!valid}>
              {current > 0 ? 'Actualizar' : 'Añadir al ticket'}
            </Button>
          </div>
          {current > 0 && onRemove && (
            <Button
              type="button"
              variant="ghost"
              className="w-full text-destructive hover:bg-destructive/10 hover:text-destructive"
              onClick={onRemove}
            >
              Quitar del ticket
            </Button>
          )}
        </form>
      </DialogContent>
    </Dialog>
  )
}
