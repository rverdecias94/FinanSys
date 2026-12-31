/* eslint-disable react/prop-types */
import { cn } from '@/lib/utils'
import { todayLocalIso } from '@/utils/dailyFxReminder'
import { formatCatalogPrice } from '@/utils/publicCatalog'
import { stockUnitShort } from '@/utils/stockUnit'
import { formatOfferEnd, offerPercent } from '@/utils/storeOffers'

/** Insignia «−20 %» de un producto en oferta (nada si no lo está). */
export function OfferBadge({ product, className }) {
  const percent = offerPercent(product.list_price, product.unit_price)
  if (percent == null) return null
  return (
    <span className={cn('tienda-accent-bg rounded-full px-2.5 py-1 text-[11px] font-bold tabular-nums', className)}>
      −{percent} %
    </span>
  )
}

/** Precio de la tienda: si hay oferta, el precio normal tachado y hasta cuándo vale. */
export default function StorePrice({ product, large = false, showEnd = true }) {
  const onOffer = product.list_price != null
  return (
    <div className="min-w-0">
      <p className={cn('font-bold tabular-nums', large ? 'tienda-ink text-xl' : 'tienda-highlight mt-0.5 text-[15px]')}>
        {onOffer && <span className="sr-only">Precio de oferta: </span>}
        {formatCatalogPrice(product.unit_price, product.currency)}
        <span className={cn('tienda-muted ml-1 font-normal', large ? 'text-sm' : 'text-xs')}>/ {stockUnitShort(product.stock_unit)}</span>
      </p>
      {onOffer && (
        <p className={cn('tienda-muted tabular-nums', large ? 'text-sm' : 'text-xs')}>
          <span className="sr-only">Precio normal: </span>
          <s>{formatCatalogPrice(product.list_price, product.currency)}</s>
        </p>
      )}
      {onOffer && showEnd && product.offer_ends_on && (
        <p className={cn('tienda-ink font-medium', large ? 'text-sm' : 'text-[11px]')}>
          {formatOfferEnd(product.offer_ends_on, todayLocalIso())}
        </p>
      )}
    </div>
  )
}
