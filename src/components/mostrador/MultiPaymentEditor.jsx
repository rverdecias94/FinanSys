// Cobros múltiples del Mostrador (F3a): lista de cobros con «Agregar cobro», lo que falta por
// moneda, el vuelto y un comprobante por cada transferencia. La lógica vive en `allocatePayments`.
import { Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import ProofCapture from '@/components/common/ProofCapture'
import { allocatePayments, parseAmount } from '@/utils/posTicket'
import { formatCatalogPrice } from '@/utils/publicCatalog'

let rowSeq = 0
export const newPaymentRow = (over = {}) => ({
  id: `pay-${Date.now()}-${rowSeq += 1}`, method: 'cash', currency: 'CUP', amountText: '', proof: null, ...over,
})

const chip = (active) => `h-9 min-w-12 rounded-full border px-3 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${active ? 'border-primary bg-primary text-primary-foreground' : 'bg-background text-muted-foreground hover:text-foreground'}`

const toPayments = (rows) => rows.map((r) => ({ ...r, hasProof: Boolean(r.proof) }))

// Lo que falta por cobrar en cada moneda con los cobros ya completos (los vacíos no cuentan).
export function pendingByCurrency(totals, rows, rates) {
  const done = rows.filter((r) => (parseAmount(r.amountText) ?? 0) > 0)
  if (!done.length) return Object.fromEntries(totals.map((t) => [t.currency, t.amount]))
  const a = allocatePayments({ totals, payments: toPayments(done), rates })
  return a.remaining
}

export const MULTI_ERRORS = {
  amount: 'Indica el importe de cada cobro',
  proof: 'Falta la foto del comprobante de cada transferencia',
  rate: 'Falta la tasa de hoy',
}

export default function MultiPaymentEditor({
  totals, rows, onRows, rates, currencies, online, busy, alloc, changeCurrency, onChangeCurrency,
}) {
  const pending = pendingByCurrency(totals, rows, rates)
  const owed = Object.entries(pending).filter(([, v]) => v > 0)
  const patch = (id, change) => onRows(rows.map((r) => (r.id === id ? { ...r, ...change } : r)))
  const remove = (id) => onRows(rows.filter((r) => r.id !== id))
  const restFor = (row) => {
    const others = rows.filter((r) => r.id !== row.id)
    const rem = pendingByCurrency(totals, others, rates)[row.currency] || 0
    return rem > 0 ? String(rem) : ''
  }
  const add = () => {
    const cur = owed[0]?.[0] || totals[0]?.currency || 'CUP'
    onRows([...rows, newPaymentRow({ currency: cur, amountText: owed[0] ? String(owed[0][1]) : '' })])
  }
  const changeOptions = currencies.filter(Boolean)

  return (
    <div className="space-y-3">
      <div className="rounded-xl border bg-muted/30 p-3">
        {totals.map(({ currency, amount }) => (
          <div key={currency} className="flex items-baseline justify-between gap-3 text-sm">
            <span className="text-muted-foreground">Total {currency}</span>
            <span className="font-bold tabular-nums">{formatCatalogPrice(amount, currency)}</span>
          </div>
        ))}
        <div
          className={`mt-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 rounded-lg px-3 py-2 text-sm font-semibold tabular-nums ${owed.length ? 'bg-warning/10 text-warning' : 'bg-success/10 text-success'}`}
          aria-live="polite"
        >
          <span>{owed.length ? 'Falta por cobrar' : 'Cubierto'}</span>
          {owed.length > 0 && (
            <span>{owed.map(([cur, v]) => formatCatalogPrice(v, cur)).join(' + ')}</span>
          )}
        </div>
      </div>

      <ul className="space-y-2">
        {rows.map((row, i) => (
          <li key={row.id} className="space-y-2 rounded-xl border p-3" data-testid="pay-row">
            <div className="flex items-center gap-2">
              <div className="grid min-w-0 flex-1 grid-cols-2 gap-1 rounded-lg bg-muted p-1" role="radiogroup" aria-label={`Método del cobro ${i + 1}`}>
                {[['cash', 'Efectivo'], ['transfer', 'Transferencia']].map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    role="radio"
                    aria-checked={row.method === id}
                    disabled={id === 'transfer' && !online}
                    onClick={() => patch(row.id, { method: id, proof: id === 'transfer' ? row.proof : null })}
                    className={`h-8 min-w-0 truncate rounded-md px-1 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40 ${row.method === id ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {rows.length > 1 && (
                <Button type="button" variant="ghost" size="icon" className="h-9 w-9 shrink-0" aria-label={`Quitar cobro ${i + 1}`} onClick={() => remove(row.id)}>
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </Button>
              )}
            </div>

            <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={`Moneda del cobro ${i + 1}`}>
              {currencies.map((code) => (
                <button key={code} type="button" role="radio" aria-checked={row.currency === code} onClick={() => patch(row.id, { currency: code })} className={chip(row.currency === code)}>
                  {code}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
              <Input
                id={`pos-pay-amount-${i}`}
                aria-label={`Importe del cobro ${i + 1} en ${row.currency}`}
                value={row.amountText}
                onChange={(e) => patch(row.id, { amountText: e.target.value })}
                placeholder={`Importe en ${row.currency}`}
                inputMode="decimal"
                autoComplete="off"
                className="h-11 text-base tabular-nums"
              />
              <Button type="button" variant="outline" disabled={!restFor(row)} onClick={() => patch(row.id, { amountText: restFor(row) })}>
                Resto
              </Button>
            </div>

            {row.method === 'transfer' && (
              <ProofCapture
                onChange={(proof) => patch(row.id, { proof })}
                disabled={busy}
                label="Foto del comprobante"
                hint="Obligatoria en cada transferencia."
              />
            )}
          </li>
        ))}
      </ul>

      {!online && (
        <p className="rounded-lg border border-warning/40 bg-warning/5 px-3 py-2 text-xs text-muted-foreground">
          Sin conexión solo se puede cobrar en efectivo (la transferencia exige foto del comprobante).
        </p>
      )}

      <Button type="button" variant="outline" className="w-full gap-2" disabled={busy || rows.length >= 6} onClick={add}>
        <Plus className="h-4 w-4" aria-hidden="true" />
        Agregar cobro
      </Button>

      <div
        className={`rounded-lg px-3 py-2 text-sm font-semibold tabular-nums ${alloc.valid ? (alloc.change ? 'bg-success/10 text-success' : 'bg-muted text-muted-foreground') : 'bg-destructive/10 text-destructive'}`}
        aria-live="polite"
        data-testid="pay-status"
      >
        {alloc.valid ? (
          alloc.change ? (
            <div className="space-y-2">
              <div className="flex items-baseline justify-between gap-3">
                <span>Vuelto</span>
                <span>{formatCatalogPrice(alloc.change.amount, alloc.change.currency)}</span>
              </div>
              {changeOptions.length > 1 && (
                <div className="flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label="Moneda del vuelto">
                  <span className="text-xs font-normal">Dar en</span>
                  {changeOptions.map((code) => (
                    <button key={code} type="button" role="radio" aria-checked={alloc.change.currency === code} onClick={() => onChangeCurrency(code)} className={chip(alloc.change.currency === code)}>
                      {code}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <span>Pago exacto</span>
          )
        ) : alloc.error === 'short' ? (
          <span>
            Faltan {alloc.shortCup > 0
              ? formatCatalogPrice(alloc.shortCup, 'CUP')
              : owed.map(([cur, v]) => formatCatalogPrice(v, cur)).join(' + ')}
          </span>
        ) : alloc.error === 'transfer_excess' ? (
          <span>La transferencia en {alloc.errorCurrency} supera lo que se debe en esa moneda</span>
        ) : (
          <span>{MULTI_ERRORS[alloc.error] || 'Revisa los cobros'}</span>
        )}
      </div>
    </div>
  )
}
