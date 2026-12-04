import { Store, Truck } from 'lucide-react'
import { formatCatalogPrice } from '@/utils/publicCatalog'

/**
 * Línea de entrega de un pedido en la lista del dueño.
 * Para mensajería muestra la zona y el costo CONGELADOS en el pedido
 * (snapshot); si no hay tarifa, dice "a consultar".
 */
export default function OrderDeliveryLine({ order }) {
  const isShipping = order?.delivery_method === 'shipping'
  const hasFee = isShipping && order.shipping_fee != null

  return (
    <div className="flex items-start gap-2 rounded-lg bg-background px-3 py-2 text-sm">
      {isShipping
        ? <Truck className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        : <Store className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
      <span className="min-w-0 break-words">
        <span className="font-medium">
          {isShipping ? 'Entrega por mensajería' : 'Recogida en tienda'}
        </span>
        {isShipping && order.delivery_zone_label && (
          <span className="mt-0.5 block text-muted-foreground">{order.delivery_zone_label}</span>
        )}
        {isShipping && order.delivery_address && (
          <span className="mt-0.5 block text-muted-foreground">{order.delivery_address}</span>
        )}
        {isShipping && (
          <span className="mt-0.5 block font-medium">
            {hasFee
              ? `Mensajería: ${formatCatalogPrice(order.shipping_fee, order.shipping_currency)}`
              : 'Mensajería: a consultar'}
          </span>
        )}
      </span>
    </div>
  )
}
