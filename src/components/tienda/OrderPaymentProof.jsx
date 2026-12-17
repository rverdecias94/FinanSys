import { CreditCard, ExternalLink } from 'lucide-react'

/** Pedido pagado por transferencia: miniatura del comprobante (abre la foto completa). */
export default function OrderPaymentProof({ order }) {
  if (order?.payment_method !== 'transfer') return null
  const url = order.payment_proof_url
  return (
    <div className="flex items-center gap-3 rounded-lg border bg-background p-2.5">
      {url ? (
        <a href={url} target="_blank" rel="noreferrer" className="shrink-0" aria-label="Ver comprobante completo">
          <img src={url} alt="Comprobante de transferencia" loading="lazy" className="h-16 w-16 rounded-md object-cover" />
        </a>
      ) : null}
      <div className="min-w-0 flex-1 text-sm">
        <p className="flex items-center gap-1.5 font-medium">
          <CreditCard className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
          Pago por transferencia
        </p>
        <p className="text-xs text-muted-foreground">
          {order.status === 'pending'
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
