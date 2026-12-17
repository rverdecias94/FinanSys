import { CreditCard, ExternalLink, Wallet } from 'lucide-react'
import { describePaymentPlan, orderPaymentEntries } from '@/utils/storePayments'

function ProofRow({ entry, pending, single }) {
  const url = entry.proofUrl
  return (
    <div className="flex items-center gap-3 rounded-lg border bg-background p-2.5">
      {url ? (
        <a href={url} target="_blank" rel="noreferrer" className="shrink-0" aria-label={`Ver comprobante${entry.currency ? ` en ${entry.currency}` : ''} completo`}>
          <img src={url} alt={`Comprobante de transferencia${entry.currency ? ` en ${entry.currency}` : ''}`} loading="lazy" className="h-16 w-16 rounded-md object-cover" />
        </a>
      ) : null}
      <div className="min-w-0 flex-1 text-sm">
        <p className="flex items-center gap-1.5 font-medium">
          <CreditCard className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          {single ? 'Pago por transferencia' : `Transferencia en ${entry.currency}`}
        </p>
        <p className="text-xs text-muted-foreground">
          {pending
            ? 'Verifica el comprobante en tu banco antes de aceptar el pedido.'
            : 'El comprobante queda adjunto al ingreso en Finanzas.'}
        </p>
        {url ? (
          <a href={url} target="_blank" rel="noreferrer" className="mt-0.5 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">
            Ver completo <ExternalLink className="h-3 w-3" aria-hidden="true" />
          </a>
        ) : null}
      </div>
    </div>
  )
}

/**
 * Cobros del pedido por moneda: una fila por cada transferencia (con su comprobante) y, si el pedido
 * mezcla métodos, un resumen «CUP: Transferencia · USD: Efectivo». Pedidos anteriores = un solo comprobante.
 */
export default function OrderPaymentProof({ order }) {
  const entries = orderPaymentEntries(order)
  const transfers = entries.filter((e) => e.method === 'transfer')
  if (!transfers.length) return null
  const pending = order.status === 'pending'
  const mixed = entries.length > 1
  return (
    <div className="space-y-2">
      {mixed && (
        <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <Wallet className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 break-words">Cobro por moneda: {describePaymentPlan(entries)}</span>
        </p>
      )}
      {transfers.map((entry) => (
        <ProofRow key={entry.currency || 'all'} entry={entry} pending={pending} single={!mixed} />
      ))}
    </div>
  )
}
