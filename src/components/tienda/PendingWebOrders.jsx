/* eslint-disable react/prop-types */
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ShoppingBag } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useBusiness } from '@/context/BusinessContext'
import { useSubscription } from '@/context/SubscriptionContext'
import { countPendingStoreOrders } from '@/services/store'

/**
 * Pedidos web que quedaron sin resolver al dejar el plan Élite. La tienda se cierra al público,
 * pero el titular debe poder aceptarlos o rechazarlos. En Élite no consulta nada (están en Pedidos).
 */
export function usePendingWebOrders() {
  const { businessId, isOwner } = useBusiness()
  const { subscription } = useSubscription()
  const planId = subscription?.plan_id
  return useQuery({
    // Cuelga de la clave de pedidos: aceptar o rechazar uno también refresca este conteo.
    queryKey: ['store-orders', businessId, 'pending-count'],
    queryFn: () => countPendingStoreOrders(businessId),
    enabled: Boolean(businessId && isOwner && planId && planId !== 'ultra'),
    refetchOnMount: 'always',
    meta: { silent: true },
  })
}

export function PendingWebOrdersNotice() {
  const { data: count = 0 } = usePendingWebOrders()
  if (!count) return null
  return (
    <div role="status" aria-label="Pedidos web pendientes"
      className="flex min-w-0 flex-col gap-3 rounded-lg border border-warning/40 bg-warning/10 p-3 sm:flex-row sm:items-center sm:justify-between sm:p-4">
      <div className="flex min-w-0 items-start gap-3">
        <ShoppingBag className="mt-0.5 h-5 w-5 shrink-0 text-warning" aria-hidden="true" />
        <p className="min-w-0 text-sm text-foreground/80">
          <strong>{count === 1 ? 'Tienes 1 pedido web por resolver.' : `Tienes ${count} pedidos web por resolver.`}</strong>{' '}
          Tu tienda ya no recibe pedidos nuevos, pero {count === 1 ? 'este sigue' : 'estos siguen'} esperando respuesta.
        </p>
      </div>
      <Button variant="outline" className="min-h-11 w-full shrink-0 sm:w-auto" asChild>
        <Link to="/sitio-web?tab=orders">Ver pedidos</Link>
      </Button>
    </div>
  )
}
