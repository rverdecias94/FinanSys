import { useEffect, useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useParams } from 'react-router-dom'
import {
  ArrowLeft, CheckCircle2, Clock, Copy, MessageCircle, PackageSearch, Store, Truck, XCircle,
} from 'lucide-react'
import { getStoreOrder } from '@/services/store'
import { generateStorePalette } from '@/utils/storeColorPalette'
import { formatCatalogPrice } from '@/utils/publicCatalog'
import { formatStoreQty } from '@/utils/storeStock'
import { notify } from '@/services/notifications'
import { orderDiscounts } from '@/utils/orderLines'
import {
  forgetOrders, isTrackingToken, myOrdersPath, orderStatusInfo, orderSteps, orderTotals,
  orderTrackingPath, readMyOrders, rememberOrder,
} from '@/utils/myOrders'

// Mientras el negocio no decide, la página vuelve a mirar el estado cada 45 s.
const PENDING_REFETCH_MS = 45_000

function formatDate(value) {
  try {
    return new Date(value).toLocaleString('es-ES', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })
  } catch {
    return ''
  }
}

function StatusIcon({ status, className }) {
  if (status === 'accepted') return <CheckCircle2 className={className} aria-hidden="true" />
  if (status === 'rejected') return <XCircle className={className} aria-hidden="true" />
  return <Clock className={className} aria-hidden="true" />
}

function Shell({ accent, slug, storeName, children }) {
  const palette = useMemo(() => generateStorePalette(accent || '#006c4e'), [accent])
  return (
    <div className="tienda-root min-h-screen" style={palette}>
      <header className="tienda-surface sticky top-0 z-40 border-b" style={{ borderColor: 'var(--store-border)' }}>
        <div className="mx-auto flex max-w-2xl items-center gap-3 px-4 py-3">
          {slug && (
            <a href={`/tienda/${encodeURIComponent(slug)}`} className="tienda-btn-outline flex h-10 w-10 items-center justify-center"
              aria-label="Volver a la tienda">
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            </a>
          )}
          <p className="tienda-display tienda-ink min-w-0 truncate text-lg font-extrabold">{storeName || 'Tu pedido'}</p>
        </div>
      </header>
      <main className="mx-auto flex max-w-2xl flex-col gap-4 px-4 py-6">{children}</main>
    </div>
  )
}

function NotFound({ slug }) {
  return (
    <Shell slug={slug}>
      <div className="flex flex-col items-center gap-3 py-16 text-center">
        <PackageSearch className="tienda-muted h-10 w-10" aria-hidden="true" />
        <p className="tienda-ink text-lg font-bold">No encontramos este pedido</p>
        <p className="tienda-muted max-w-sm text-sm">Revisa que el enlace esté completo o pídele al negocio que te lo envíe de nuevo.</p>
      </div>
    </Shell>
  )
}

/** /tienda/:slug/pedido/:token — estado y detalle de un pedido, sin sesión. */
export default function TiendaPedido() {
  const { slug, token } = useParams()
  const validToken = isTrackingToken(token)

  const orderQuery = useQuery({
    queryKey: ['store-order', token],
    queryFn: () => getStoreOrder(token),
    enabled: validToken,
    retry: 1,
    refetchInterval: (query) => (query.state.data?.status === 'pending' ? PENDING_REFETCH_MS : false),
  })
  const order = orderQuery.data

  // Abrir el enlace en otro dispositivo también lo suma a «Mis pedidos» de esa tienda.
  useEffect(() => {
    if (order && slug) rememberOrder(slug, { token, orderNumber: order.order_number, createdAt: order.created_at })
  }, [order, slug, token])

  if (!validToken) return <NotFound slug={slug} />
  if (orderQuery.isLoading) {
    return (
      <Shell slug={slug}>
        <div className="h-40 animate-pulse rounded-2xl bg-stone-200" />
        <div className="h-64 animate-pulse rounded-2xl bg-stone-200" />
      </Shell>
    )
  }
  if (orderQuery.isError) {
    return (
      <Shell slug={slug}>
        <p className="tienda-muted py-16 text-center text-sm">No se pudo cargar el pedido. Revisa tu conexión y recarga la página.</p>
      </Shell>
    )
  }
  if (!order) return <NotFound slug={slug} />

  const storeSlug = order.store?.slug || slug
  const info = orderStatusInfo(order.status)
  const steps = orderSteps(order.status)
  const totals = orderTotals(order)
  const wa = order.store?.whatsapp?.replace(/\D/g, '') || ''
  const waUrl = wa
    ? `https://wa.me/${wa}?text=${encodeURIComponent(`Hola, te escribo por mi pedido *#${order.order_number}* en *${order.store?.name || 'tu tienda'}*.`)}`
    : null

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href)
      notify.success('Enlace copiado')
    } catch {
      notify.error('No se pudo copiar', { description: 'Copia la dirección desde la barra del navegador.' })
    }
  }

  return (
    <Shell accent={order.store?.color} slug={storeSlug} storeName={order.store?.name}>
      <section className="tienda-surface flex flex-col items-center gap-2 rounded-2xl border p-5 text-center"
        style={{ borderColor: 'var(--store-border)' }} aria-label="Estado del pedido">
        <p className="tienda-muted text-xs font-medium uppercase tracking-wide">Pedido</p>
        <p className="tienda-display text-3xl font-extrabold" style={{ color: 'var(--store-accent)' }}>#{order.order_number}</p>
        <p className="tienda-muted text-xs">{formatDate(order.created_at)}</p>
        <div role="status" className="mt-2 flex items-center gap-2">
          <StatusIcon status={order.status} className={`h-5 w-5 ${info.tone === 'bad' ? 'text-red-600' : ''}`} />
          <span className="tienda-ink text-base font-bold">{info.label}</span>
        </div>
        {info.hint && <p className="tienda-muted max-w-sm text-sm">{info.hint}</p>}
        <ol className="mt-3 flex w-full max-w-xs items-center gap-2" aria-label="Pasos del pedido">
          {steps.map((s, i) => (
            <li key={s.key} className="flex flex-1 items-center gap-2">
              {i > 0 && <span className="h-0.5 flex-1 rounded" style={{ background: s.done ? 'var(--store-accent)' : 'var(--store-border)' }} />}
              <span className={`text-xs font-semibold ${s.done ? 'tienda-ink' : 'tienda-muted'} ${s.bad ? 'text-red-600' : ''}`}>{s.label}</span>
            </li>
          ))}
        </ol>
      </section>

      <section className="tienda-surface rounded-2xl border p-5" style={{ borderColor: 'var(--store-border)' }} aria-label="Detalle del pedido">
        <ul className="divide-y" style={{ borderColor: 'var(--store-border)' }}>
          {(order.items || []).map((it, i) => (
            <li key={i} className="flex items-baseline justify-between gap-3 py-2 text-sm">
              <span className="tienda-ink min-w-0">
                {it.name} <span className="tienda-muted">× {formatStoreQty(it.quantity, it)}</span>
                {it.list_price != null && (
                  <span className="tienda-muted block text-xs">
                    En oferta, antes <s>{formatCatalogPrice(it.list_price, it.currency)}</s>
                  </span>
                )}
              </span>
              <span className="tienda-ink shrink-0 font-semibold tabular-nums">
                {formatCatalogPrice(Number(it.unit_price) * Number(it.quantity), it.currency)}
              </span>
            </li>
          ))}
          {orderDiscounts(order.items).map(({ currency, amount }) => (
            <li key={`cupon-${currency}`} className="tienda-accent flex items-baseline justify-between gap-3 py-2 text-sm font-semibold">
              <span className="min-w-0 break-all">Cupón {order.coupon_code}</span>
              <span className="shrink-0 tabular-nums">−{formatCatalogPrice(amount, currency)}</span>
            </li>
          ))}
        </ul>
        {order.delivery_method === 'shipping' && order.shipping_fee != null && (
          <p className="tienda-muted mt-2 flex justify-between text-sm">
            <span>Mensajería{order.delivery_zone_label ? ` · ${order.delivery_zone_label}` : ''}</span>
            <span className="tabular-nums">{formatCatalogPrice(order.shipping_fee, order.shipping_currency)}</span>
          </p>
        )}
        {totals.length > 0 && (
          <p className="tienda-ink mt-3 flex justify-between border-t pt-3 text-base font-bold" style={{ borderColor: 'var(--store-border)' }}>
            <span>Total</span>
            <span className="tabular-nums">{totals.map((t) => formatCatalogPrice(t.amount, t.currency)).join(' + ')}</span>
          </p>
        )}
        <p className="tienda-muted mt-3 inline-flex items-center gap-1.5 text-sm">
          {order.delivery_method === 'shipping'
            ? <><Truck className="h-4 w-4" aria-hidden="true" /> Entrega por mensajería</>
            : <><Store className="h-4 w-4" aria-hidden="true" /> Recogida en tienda</>}
        </p>
      </section>

      {waUrl && (
        <a href={waUrl} target="_blank" rel="noreferrer"
          className="flex items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold text-white"
          style={{ background: '#25D366' }}>
          <MessageCircle className="h-4 w-4" aria-hidden="true" />
          Escribir al negocio
        </a>
      )}
      <div className="grid grid-cols-2 gap-2">
        <button type="button" className="tienda-btn-outline flex h-11 items-center justify-center gap-2 text-sm font-semibold" onClick={copyLink}>
          <Copy className="h-4 w-4" aria-hidden="true" /> Copiar enlace
        </button>
        {storeSlug && (
          <a href={myOrdersPath(storeSlug)} className="tienda-btn-outline flex h-11 items-center justify-center text-sm font-semibold">
            Mis pedidos
          </a>
        )}
      </div>
      <p className="tienda-muted text-center text-xs">Guarda este enlace: con él puedes ver tu pedido cuando quieras. Cualquiera que lo tenga también podrá verlo.</p>
    </Shell>
  )
}

/** /tienda/:slug/mis-pedidos — pedidos guardados en este navegador. */
export function TiendaMisPedidos() {
  const { slug } = useParams()
  const saved = useMemo(() => readMyOrders(slug), [slug])
  const tokens = saved.map((o) => o.token)

  const ordersQuery = useQuery({
    queryKey: ['store-my-orders', slug, tokens.join(',')],
    queryFn: async () => Promise.all(tokens.map((t) => getStoreOrder(t).then((o) => ({ token: t, order: o })))),
    enabled: tokens.length > 0,
    retry: 1,
  })

  // Los códigos que la tienda ya no reconoce se quitan de la lista.
  useEffect(() => {
    const gone = (ordersQuery.data || []).filter((r) => r.order == null).map((r) => r.token)
    if (gone.length) forgetOrders(slug, gone)
  }, [ordersQuery.data, slug])

  const rows = (ordersQuery.data || []).filter((r) => r.order)
  const first = rows[0]?.order

  return (
    <Shell accent={first?.store?.color} slug={slug} storeName={first?.store?.name || 'Mis pedidos'}>
      <h1 className="tienda-ink text-xl font-bold">Mis pedidos</h1>
      {tokens.length === 0 ? (
        <p className="tienda-muted text-sm">Todavía no hay pedidos guardados en este navegador.</p>
      ) : ordersQuery.isLoading ? (
        <div className="h-40 animate-pulse rounded-2xl bg-stone-200" />
      ) : ordersQuery.isError ? (
        <p className="tienda-muted text-sm">No se pudieron cargar tus pedidos. Revisa tu conexión y recarga la página.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {rows.map(({ token, order }) => {
            const info = orderStatusInfo(order.status)
            return (
              <li key={token}>
                <a href={orderTrackingPath(slug, token)}
                  className="tienda-surface flex items-center justify-between gap-3 rounded-xl border p-4"
                  style={{ borderColor: 'var(--store-border)' }}>
                  <span className="min-w-0">
                    <span className="tienda-ink block font-bold">Pedido #{order.order_number}</span>
                    <span className="tienda-muted block text-xs">{formatDate(order.created_at)}</span>
                  </span>
                  <span className="tienda-ink inline-flex shrink-0 items-center gap-1.5 text-sm font-semibold">
                    <StatusIcon status={order.status} className={`h-4 w-4 ${info.tone === 'bad' ? 'text-red-600' : ''}`} />
                    {info.label}
                  </span>
                </a>
              </li>
            )
          })}
        </ul>
      )}
    </Shell>
  )
}
