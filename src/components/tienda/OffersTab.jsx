/* eslint-disable react/prop-types */
import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Copy, Info, Loader2, Pause, Pencil, Play, Plus, Tag, Ticket, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { notify, getSupabaseErrorMessage } from '@/services/notifications'
import {
  deleteStoreCoupon, deleteStoreOffer, isMissingOffersError, listOfferProducts, listStoreCoupons,
  listStoreOffers, setStoreCouponActive,
} from '@/services/storeOffers'
import { todayLocalIso } from '@/utils/dailyFxReminder'
import { formatCatalogPrice } from '@/utils/publicCatalog'
import { stockUnitShort } from '@/utils/stockUnit'
import { couponStatus, formatDay, offerMargin, offerPercent, offerStatus } from '@/utils/storeOffers'
import { CouponDialog, OfferDialog } from '@/components/tienda/OfferDialogs'

const OFFER_STATUS = {
  active: { label: 'Activa', variant: 'secondary' },
  scheduled: { label: 'Programada', variant: 'outline' },
  expired: { label: 'Terminada', variant: 'outline' },
  no_effect: { label: 'Sin efecto', variant: 'destructive' },
}
const COUPON_STATUS = {
  active: { label: 'Activo', variant: 'secondary' },
  paused: { label: 'Pausado', variant: 'outline' },
  expired: { label: 'Vencido', variant: 'outline' },
  used_up: { label: 'Agotado', variant: 'outline' },
}

const couponValue = (c) => (c.kind === 'percent' ? `${Number(c.value)} %` : formatCatalogPrice(c.value, c.currency))

/** Texto listo para pegar en WhatsApp. */
export function couponMessage(coupon, storeUrl) {
  const min = coupon.kind === 'amount'
    ? ` en compras desde ${formatCatalogPrice(coupon.min_purchase, coupon.currency)}` : ''
  return [
    `Usa el cupón *${coupon.code}* y llévate ${couponValue(coupon)} de descuento${min}.`,
    `Vale hasta el ${formatDay(coupon.ends_on)}. No incluye productos en oferta.`,
    storeUrl || '',
  ].filter(Boolean).join('\n')
}

function Section({ icon: Icon, title, hint, action, children }) {
  return (
    <section className="space-y-3">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <Icon className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
            {title}
          </h2>
          <p className="mt-0.5 text-sm text-muted-foreground">{hint}</p>
        </div>
        {action}
      </div>
      {children}
    </section>
  )
}

function Empty({ children }) {
  return (
    <p className="rounded-xl border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">{children}</p>
  )
}

function IconAction({ label, icon: Icon, onClick, disabled, danger = false }) {
  return (
    <Button
      type="button" variant="ghost" size="icon" aria-label={label} title={label}
      className={`h-11 w-11 shrink-0 ${danger ? 'text-destructive hover:text-destructive' : 'text-muted-foreground'}`}
      onClick={onClick} disabled={disabled}
    >
      <Icon className="h-4 w-4" aria-hidden="true" />
    </Button>
  )
}

function OfferRow({ offer, today, busy, onEdit, onDelete }) {
  const product = offer.products
  const status = offerStatus(offer, product, today)
  const info = OFFER_STATUS[status]
  const margin = status === 'expired' ? null : offerMargin(Number(offer.offer_price), product)
  const percent = offerPercent(product?.unit_price, offer.offer_price)
  return (
    <li className="flex items-start gap-2 p-3 sm:p-4">
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <p className="min-w-0 break-words font-medium">{product?.name || 'Producto'}</p>
          <Badge variant={info.variant} className="shrink-0">{info.label}</Badge>
        </div>
        <p className="flex flex-wrap items-baseline gap-x-2 text-sm tabular-nums">
          <span>
            <strong>{formatCatalogPrice(offer.offer_price, offer.currency)}</strong>
            <span className="text-muted-foreground"> / {stockUnitShort(product?.stock_unit)}</span>
          </span>
          {status !== 'no_effect' && product && (
            <span className="text-muted-foreground">
              <s>{formatCatalogPrice(product.unit_price, product.currency)}</s>{percent != null && ` · −${percent} %`}
            </span>
          )}
        </p>
        <p className="text-xs text-muted-foreground">
          Del {formatDay(offer.starts_on)} al {formatDay(offer.ends_on)}
        </p>
        {status === 'no_effect' && (
          <p className="flex items-start gap-1.5 text-xs font-medium text-destructive">
            <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            El precio normal ya no es mayor, o cambió la moneda. La tienda cobra el precio normal.
          </p>
        )}
        {margin?.kind === 'loss' && status !== 'no_effect' && (
          <p className="flex items-start gap-1.5 text-xs font-medium text-destructive">
            <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            Pierdes {formatCatalogPrice(margin.amount, offer.currency)} por {stockUnitShort(product?.stock_unit)}: te costó {formatCatalogPrice(margin.cost, offer.currency)}.
          </p>
        )}
      </div>
      <div className="flex shrink-0">
        <IconAction label={`Editar oferta de ${product?.name}`} icon={Pencil} onClick={onEdit} disabled={busy} />
        <IconAction label={`Quitar oferta de ${product?.name}`} icon={Trash2} onClick={onDelete} disabled={busy} danger />
      </div>
    </li>
  )
}

function CouponRow({ coupon, today, busy, storeUrl, onEdit, onDelete, onToggle }) {
  const status = couponStatus(coupon, coupon.uses, today)
  const info = COUPON_STATUS[status]
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(couponMessage(coupon, storeUrl))
      notify.success('Mensaje copiado', { description: 'Pégalo en WhatsApp o donde quieras.' })
    } catch {
      notify.error('No se pudo copiar', { description: `El código es ${coupon.code}.` })
    }
  }
  return (
    <li className="flex flex-col gap-1 p-3 sm:flex-row sm:items-start sm:gap-2 sm:p-4">
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <p className="min-w-0 break-all font-semibold tracking-wide">{coupon.code}</p>
          <Badge variant={info.variant} className="shrink-0">{info.label}</Badge>
        </div>
        <p className="text-sm tabular-nums">
          <strong>{couponValue(coupon)}</strong>
          <span className="text-muted-foreground">
            {' de descuento'}
            {coupon.kind === 'amount' && ` · compra mínima ${formatCatalogPrice(coupon.min_purchase, coupon.currency)}`}
          </span>
        </p>
        <p className="text-xs text-muted-foreground">
          Usado {coupon.uses}{coupon.max_uses != null ? ` de ${coupon.max_uses}` : coupon.uses === 1 ? ' vez' : ' veces'}
          {' · '}{status === 'expired' ? 'venció' : 'vence'} el {formatDay(coupon.ends_on)}
        </p>
      </div>
      <div className="-ml-3 flex shrink-0 sm:ml-0">
        {status === 'active' && <IconAction label={`Copiar mensaje del cupón ${coupon.code}`} icon={Copy} onClick={copy} />}
        {(status === 'active' || status === 'paused') && (
          <IconAction
            label={`${coupon.is_active ? 'Pausar' : 'Activar'} cupón ${coupon.code}`}
            icon={coupon.is_active ? Pause : Play} onClick={onToggle} disabled={busy}
          />
        )}
        <IconAction label={`Editar cupón ${coupon.code}`} icon={Pencil} onClick={onEdit} disabled={busy} />
        <IconAction label={`Eliminar cupón ${coupon.code}`} icon={Trash2} onClick={onDelete} disabled={busy} danger />
      </div>
    </li>
  )
}

/** Pestaña «Ofertas» de Sitio Web (plan Élite). */
export default function OffersTab({ businessId, storeUrl }) {
  const queryClient = useQueryClient()
  const today = todayLocalIso()
  const [offerDialog, setOfferDialog] = useState({ open: false, offer: null })
  const [couponDialog, setCouponDialog] = useState({ open: false, coupon: null })
  const [removing, setRemoving] = useState(null) // { type: 'offer' | 'coupon', id, name }

  // Cambian desde otras pantallas (precio, costo, pedidos): siempre al día al entrar.
  const fresh = { enabled: Boolean(businessId), staleTime: 0, refetchOnMount: 'always' }
  const offersQuery = useQuery({
    queryKey: ['store-offers', businessId], queryFn: () => listStoreOffers(businessId), retry: (n, e) => n < 2 && !isMissingOffersError(e), ...fresh,
  })
  const couponsQuery = useQuery({
    queryKey: ['store-coupons', businessId], queryFn: () => listStoreCoupons(businessId), retry: (n, e) => n < 2 && !isMissingOffersError(e), ...fresh,
  })
  const productsQuery = useQuery({
    queryKey: ['store-offer-products', businessId], queryFn: () => listOfferProducts(businessId), ...fresh,
  })
  const offers = useMemo(() => offersQuery.data || [], [offersQuery.data])
  const coupons = couponsQuery.data || []
  const products = useMemo(() => productsQuery.data || [], [productsQuery.data])

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['store-offers', businessId] })
    queryClient.invalidateQueries({ queryKey: ['store-coupons', businessId] })
  }
  const fail = (err) => notify.error(getSupabaseErrorMessage(err))

  const removeMutation = useMutation({
    meta: { silentError: true },
    mutationFn: ({ type, id }) => (type === 'offer' ? deleteStoreOffer(id) : deleteStoreCoupon(id)),
    onSuccess: (_d, { type }) => {
      notify.success(type === 'offer' ? 'Oferta quitada' : 'Cupón eliminado')
      refresh()
    },
    onError: fail,
    onSettled: () => setRemoving(null),
  })
  const toggleMutation = useMutation({
    meta: { silentError: true },
    mutationFn: (c) => setStoreCouponActive(c.id, !c.is_active),
    onSuccess: (_d, c) => {
      notify.success(c.is_active ? 'Cupón pausado' : 'Cupón activado')
      refresh()
    },
    onError: fail,
  })
  const busy = removeMutation.isPending || toggleMutation.isPending

  if (isMissingOffersError(offersQuery.error) || isMissingOffersError(couponsQuery.error)) {
    return <Empty>Las ofertas y los cupones aún no están activos. Avísale a soporte.</Empty>
  }
  if (offersQuery.isLoading || couponsQuery.isLoading || productsQuery.isLoading) {
    return (
      <div className="flex h-32 items-center justify-center" role="status" aria-label="Cargando ofertas">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" aria-hidden="true" />
      </div>
    )
  }
  if (offersQuery.isError || couponsQuery.isError || productsQuery.isError) {
    return (
      <div className="space-y-3 rounded-xl border border-dashed py-8 text-center">
        <p className="text-sm text-destructive">No se pudieron cargar las ofertas. Revisa tu conexión.</p>
        <Button
          type="button" variant="outline"
          onClick={() => { offersQuery.refetch(); couponsQuery.refetch(); productsQuery.refetch() }}
        >
          Reintentar
        </Button>
      </div>
    )
  }

  return (
    <div className="space-y-8">
      <p role="note" className="flex items-start gap-2 rounded-lg border bg-muted/40 p-3 text-sm text-foreground/80">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
        Valen solo en tu Sitio Web. En el Mostrador se cobra siempre el precio normal.
      </p>

      <Section
        icon={Tag} title="Productos en oferta"
        hint="Un precio rebajado por unos días. Empieza y termina solo."
        action={(
          <Button type="button" className="min-h-11 w-full sm:w-auto" disabled={!products.length} onClick={() => setOfferDialog({ open: true, offer: null })}>
            <Plus className="h-4 w-4" aria-hidden="true" /> Nueva oferta
          </Button>
        )}
      >
        {offers.length ? (
          <ul className="divide-y rounded-xl border">
            {offers.map((offer) => (
              <OfferRow
                key={offer.id} offer={offer} today={today} busy={busy}
                onEdit={() => setOfferDialog({ open: true, offer })}
                onDelete={() => setRemoving({ type: 'offer', id: offer.id, name: offer.products?.name })}
              />
            ))}
          </ul>
        ) : (
          <Empty>
            {products.length
              ? 'Aún no tienes ofertas. Tus clientes verán el precio anterior tachado.'
              : 'Primero pon algún producto a la venta en tu Sitio Web.'}
          </Empty>
        )}
      </Section>

      <Section
        icon={Ticket} title="Cupones"
        hint="Un código para repartir por WhatsApp. No se suma a los productos en oferta."
        action={(
          <Button type="button" className="min-h-11 w-full sm:w-auto" onClick={() => setCouponDialog({ open: true, coupon: null })}>
            <Plus className="h-4 w-4" aria-hidden="true" /> Nuevo cupón
          </Button>
        )}
      >
        {coupons.length ? (
          <ul className="divide-y rounded-xl border">
            {coupons.map((coupon) => (
              <CouponRow
                key={coupon.id} coupon={coupon} today={today} busy={busy} storeUrl={storeUrl}
                onEdit={() => setCouponDialog({ open: true, coupon })}
                onToggle={() => toggleMutation.mutate(coupon)}
                onDelete={() => setRemoving({ type: 'coupon', id: coupon.id, name: coupon.code })}
              />
            ))}
          </ul>
        ) : (
          <Empty>Aún no tienes cupones. Prueba con uno del 10 % para tus clientes de siempre.</Empty>
        )}
      </Section>

      {offerDialog.open && (
        <OfferDialog
          offer={offerDialog.offer} offers={offers} products={products} businessId={businessId} today={today}
          onClose={() => setOfferDialog({ open: false, offer: null })} onSaved={refresh}
        />
      )}
      {couponDialog.open && (
        <CouponDialog
          coupon={couponDialog.coupon} offers={offers} products={products} businessId={businessId} today={today}
          onClose={() => setCouponDialog({ open: false, coupon: null })} onSaved={refresh}
        />
      )}
      <ConfirmDialog
        open={Boolean(removing)}
        onOpenChange={(open) => { if (!open) setRemoving(null) }}
        title={removing?.type === 'coupon' ? `¿Eliminar el cupón ${removing?.name}?` : `¿Quitar la oferta de ${removing?.name}?`}
        description={removing?.type === 'coupon'
          ? 'Dejará de funcionar para todos. Los pedidos que ya lo usaron conservan su descuento.'
          : 'La tienda vuelve al precio normal. Los pedidos ya hechos conservan su precio.'}
        confirmText={removing?.type === 'coupon' ? 'Eliminar' : 'Quitar'}
        onConfirm={() => removeMutation.mutate(removing)}
        loading={removeMutation.isPending}
        tone="destructive"
      />
    </div>
  )
}
