import { useMemo, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { getSupabaseErrorMessage, notify } from '@/services/notifications'
import { closePosShift } from '@/services/store'
import { arqueoPayload, arqueoReady, buildArqueo, differenceWord } from '@/utils/shiftClose'
import { formatCatalogPrice } from '@/utils/publicCatalog'

const money = (v, cur) => formatCatalogPrice(v, cur)
const diffClass = (d) => (d === 0 ? 'text-success' : d > 0 ? 'text-warning' : 'text-destructive')

function DiffLine({ difference, currency }) {
  if (difference == null) return <span className="text-muted-foreground">—</span>
  const sign = difference > 0 ? '+' : difference < 0 ? '−' : ''
  return (
    <span className={`font-semibold tabular-nums ${diffClass(difference)}`}>
      {differenceWord(difference)}{difference !== 0 && <> {sign}{money(Math.abs(difference), currency)}</>}
    </span>
  )
}

/**
 * Arqueo al cerrar el turno: por moneda, efectivo esperado (fondo + cobros en efectivo netos de vuelto)
 * frente al efectivo contado. La diferencia se muestra y se guarda; NO crea movimientos contables.
 * Las transferencias se muestran aparte (no están en el cajón).
 */
export default function ShiftCloseCard({ totals, date, since, all }) {
  const queryClient = useQueryClient()
  const [opening, setOpening] = useState({})
  const [counted, setCounted] = useState({})
  const [note, setNote] = useState('')
  const [uuid, setUuid] = useState(() => crypto.randomUUID())
  const [saved, setSaved] = useState(null)

  const rows = useMemo(() => buildArqueo({ totals, opening, counted }), [totals, opening, counted])
  const ready = arqueoReady(rows)

  const mutation = useMutation({
    mutationFn: () => {
      const { opening: o, counted: c } = arqueoPayload(rows)
      return closePosShift({ date, since, all, opening: o, counted: c, note, clientUuid: uuid })
    },
    onSuccess: (data) => {
      setSaved(data)
      notify.success('Cierre de turno guardado')
      queryClient.invalidateQueries({ queryKey: ['pos-shift'] })
    },
    onError: (err) => notify.error(getSupabaseErrorMessage(err)),
  })

  const reset = () => {
    setSaved(null)
    setOpening({})
    setCounted({})
    setNote('')
    setUuid(crypto.randomUUID())
  }

  if (rows.length === 0) return null

  if (saved) {
    const cur = Object.keys(saved.expected || {}).sort()
    return (
      <section aria-label="Cierre guardado" className="space-y-2 rounded-xl border bg-card p-3">
        <p className="flex items-center gap-2 text-sm font-semibold">
          <CheckCircle2 className="h-4 w-4 text-success" aria-hidden="true" />
          Cierre guardado
        </p>
        <ul className="space-y-1.5">
          {cur.map((c) => (
            <li key={c} className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 text-sm">
              <span className="font-medium">{c}</span>
              <span className="text-xs text-muted-foreground tabular-nums">
                Esperado {money(saved.expected[c], c)} · Contado {money(saved.counted[c], c)}
              </span>
              <DiffLine difference={Number(saved.difference[c])} currency={c} />
            </li>
          ))}
        </ul>
        <Button type="button" variant="outline" size="sm" onClick={reset}>Hacer otro cierre</Button>
      </section>
    )
  }

  return (
    <section aria-label="Arqueo de caja" className="space-y-3 rounded-xl border bg-card p-3">
      <div>
        <h3 className="text-sm font-semibold">Cuadrar el efectivo</h3>
        <p className="text-xs text-muted-foreground">
          Cuenta el efectivo del cajón por moneda. La diferencia solo se guarda en el cierre: no cambia tus cuentas.
        </p>
      </div>

      {rows.map((r) => (
        <div key={r.currency} className="min-w-0 space-y-2 rounded-lg border bg-background p-3">
          <div className="flex items-baseline justify-between gap-3">
            <p className="text-sm font-semibold">{r.currency}</p>
            <p className="text-xs text-muted-foreground">
              Cobros en efectivo <span className="font-medium text-foreground tabular-nums">{money(r.sales, r.currency)}</span>
            </p>
          </div>
          <div className="grid min-w-0 gap-2 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor={`open-${r.currency}`} className="text-xs">Fondo inicial (opcional)</Label>
              <Input
                id={`open-${r.currency}`}
                inputMode="decimal"
                placeholder="0"
                className="h-10"
                value={opening[r.currency] ?? ''}
                aria-invalid={r.state === 'invalid' && r.expected == null}
                onChange={(e) => setOpening((o) => ({ ...o, [r.currency]: e.target.value }))}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor={`count-${r.currency}`} className="text-xs">Efectivo contado</Label>
              <Input
                id={`count-${r.currency}`}
                inputMode="decimal"
                placeholder="Lo que hay en el cajón"
                className="h-10"
                value={counted[r.currency] ?? ''}
                aria-invalid={r.state === 'invalid'}
                onChange={(e) => setCounted((c) => ({ ...c, [r.currency]: e.target.value }))}
              />
            </div>
          </div>
          <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-sm">
            <span className="text-xs text-muted-foreground">
              Esperado <span className="font-semibold text-foreground tabular-nums">{r.expected == null ? '—' : money(r.expected, r.currency)}</span>
            </span>
            <DiffLine difference={r.difference} currency={r.currency} />
          </div>
          {r.transfers !== 0 && (
            <p className="text-xs text-muted-foreground">
              Transferencias del turno (no están en el cajón): <span className="font-medium text-foreground tabular-nums">{money(r.transfers, r.currency)}</span>
            </p>
          )}
        </div>
      ))}

      <div className="space-y-1">
        <Label htmlFor="shift-note" className="text-xs">Nota (opcional)</Label>
        <Input id="shift-note" className="h-10" maxLength={280} value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
      <Button
        type="button"
        className="w-full"
        disabled={!ready}
        loading={mutation.isPending}
        onClick={() => mutation.mutate()}
      >
        Guardar cierre
      </Button>
    </section>
  )
}
