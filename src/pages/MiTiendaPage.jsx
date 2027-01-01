import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, Navigate, useLocation, useSearchParams } from 'react-router-dom'
import {
  Bell, Check, ChevronDown, ChevronLeft, ChevronRight, Crown, ExternalLink, Image, Link2, Loader2, MessageCircle,
  Package, Plus, Rocket, Search, Settings, ShoppingBag, Store, Tag, X,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Badge } from '@/components/ui/badge'
import { useBusiness } from '@/context/BusinessContext'
import { useSubscription } from '@/context/SubscriptionContext'
import { useCurrency } from '@/context/CurrencyContext'
import {
  getStoreSettings, listStoreOrders, uploadProductImage, acceptStoreOrder, rejectStoreOrder,
} from '@/services/store'
import { cn } from '@/lib/utils'
import { formatCatalogPrice } from '@/utils/publicCatalog'
import { stockUnitPlural, stockUnitShort } from '@/utils/stockUnit'
import { saleQuotaStatus } from '@/utils/saleQuota'
import { isPrepared, saleChannelLabel } from '@/utils/preparedProducts'
import { supportsPreparedProducts } from '@/services/preparedProducts'
import { parseDeepLinkId } from '@/utils/notificationDeepLinks'
import {
  PreparedCounterEditor, PreparedEditButton, PreparedProductDialog,
} from '@/components/tienda/PreparedProducts'
import { isSetupPending, resolveStoreTab } from '@/utils/storeTabs'
import { orderTrackingUrl } from '@/utils/myOrders'
import { netTotals, orderDiscounts } from '@/utils/orderLines'
import OffersTab from '@/components/tienda/OffersTab'
import { useStoreSettingsForm, usePublishStore } from '@/components/tienda/useStoreSettingsForm'
import StoreSettingsTab from '@/components/tienda/StoreSettingsTab'
import StoreSetupWizard from '@/components/tienda/StoreSetupWizard'
import {
  ARCHIVE_AFTER_DAYS, ORDERS_PAGE_SIZE, countOrdersByFilter, matchesOrderFilter, paginate,
} from '@/utils/orderArchive'
import OrderDeliveryLine from '@/components/tienda/OrderDeliveryLine'
import OrderPaymentProof from '@/components/tienda/OrderPaymentProof'
import OrderCourierPanel from '@/components/tienda/OrderCourierPanel'
import { PendingWebOrdersNotice, usePendingWebOrders } from '@/components/tienda/PendingWebOrders'
import { notify, getSupabaseErrorMessage } from '@/services/notifications'
import { supabase } from '@/config/supabase'
import { fetchAllRows } from '@/services/fetchAllRows'
import { useNotifications } from '@/context/NotificationsContext'

const supportsNotifications = typeof Notification !== 'undefined'

const ORDER_STATUS = {
  pending:  { label: 'Pendiente',    variant: 'outline' },
  accepted: { label: 'Aceptada',     variant: 'secondary' },
  rejected: { label: 'No aceptada',  variant: 'destructive' },
}

// Pendientes primero (es lo que hay que atender) y «Todos» al final.
const ORDER_FILTERS = [
  { value: 'pending', label: 'Pendientes' },
  { value: 'accepted', label: 'Aceptadas' },
  { value: 'rejected', label: 'No aceptadas' },
  { value: 'archived', label: 'Archivadas' },
  { value: 'all', label: 'Todos' },
]

// Total del pedido agrupado por moneda (no mezcla CUP y USD).
// Total del pedido por moneda: solo productos. La mensajería es dinero de paso del mensajero
// (no es ingreso del negocio) y se muestra aparte en la línea de entrega.
function orderTotals(order) {
  return netTotals(order.items).map(({ currency, amount }) => formatCatalogPrice(amount, currency))
}

// Tiempo transcurrido legible para escanear la cola de pedidos.
function orderTimeAgo(iso) {
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60000)
  if (min < 1) return 'ahora mismo'
  if (min < 60) return `hace ${min} min`
  const hrs = Math.round(min / 60)
  if (hrs < 24) return `hace ${hrs} h`
  const days = Math.round(hrs / 24)
  if (days < 7) return `hace ${days} d`
  return new Date(iso).toLocaleDateString('es-CU', { day: '2-digit', month: 'short' })
}

// Enlace de WhatsApp al cliente, solo si su contacto parece un teléfono.
// Asume prefijo Cuba (53) cuando el número local no trae código de país.
function orderWhatsappUrl(order, trackingUrl = null) {
  const raw = String(order.customer_contact || '')
  if (raw.includes('@')) return null
  let digits = raw.replace(/\D/g, '')
  if (digits.length < 8 || digits.length > 15) return null
  if (digits.length === 8) digits = `53${digits}`
  const body = `Hola ${order.customer_name || ''}, te escribo por tu pedido #${order.order_number ?? ''} en la tienda.`
    + (trackingUrl ? `\nPuedes ver cómo va aquí: ${trackingUrl}` : '')
  return `https://wa.me/${digits}?text=${encodeURIComponent(body.trim())}`
}

function EliteUpsell() {
  return (
    <div className="flex min-h-[50vh] flex-col items-center justify-center px-4 py-16 text-center">
      <div className="mb-5 flex h-20 w-20 items-center justify-center rounded-2xl bg-primary/10">
        <Crown className="h-10 w-10 text-primary" aria-hidden="true" />
      </div>
      <h2 className="text-2xl font-bold tracking-tight">Sitio Web — plan Élite</h2>
      <p className="mt-3 max-w-md text-muted-foreground">
        Crea una tienda online con fotos de productos, categorías, carrito y pedidos vía WhatsApp.
        Disponible en el plan <strong>Élite</strong>.
      </p>
      <Button className="mt-6" asChild>
        <a href="/cuenta/plan">Ver planes</a>
      </Button>
    </div>
  )
}

function NegocioStoreNotice() {
  return (
    <div role="note" className="flex min-w-0 flex-col gap-3 rounded-lg border bg-muted/40 p-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 items-start gap-3">
        <Crown className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
        <p className="text-sm text-foreground/80">
          Aquí preparas los productos y las cajas del Mostrador.
          ¿Quieres una tienda online con pedidos por internet? Eso llega con el plan <strong>Élite</strong>.
        </p>
      </div>
      <Button variant="outline" className="min-h-11 shrink-0" asChild>
        <a href="/cuenta/plan">Ver planes</a>
      </Button>
    </div>
  )
}

/** Tienda cerrada por plan con pedidos sin resolver: solo la lista de pedidos y por qué está así. */
function ClosedStoreOrders({ businessId, slug }) {
  return (
    <div className="space-y-6 animate-in fade-in duration-500">
      <h1 className="flex items-center gap-3 text-2xl font-bold tracking-tight sm:text-3xl">
        <div className="rounded-lg bg-primary/10 p-2">
          <Store className="h-8 w-8 text-primary" aria-hidden="true" />
        </div>
        Pedidos web pendientes
      </h1>
      <div role="note" className="flex min-w-0 flex-col gap-3 rounded-lg border bg-muted/40 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <Crown className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
          <p className="min-w-0 text-sm text-foreground/80">
            Tu tienda web está cerrada al público porque viene con el plan <strong>Élite</strong>. Aquí puedes
            aceptar o rechazar los pedidos que ya habías recibido. Tu configuración sigue guardada: si vuelves
            a Élite, la tienda reaparece tal como estaba.
          </p>
        </div>
        <Button variant="outline" className="min-h-11 shrink-0" asChild>
          <a href="/cuenta/plan">Ver planes</a>
        </Button>
      </div>
      <StoreOrders businessId={businessId} slug={slug} />
    </div>
  )
}

function StoreOrders({ businessId, slug = null }) {
  const location = useLocation()
  const queryClient = useQueryClient()
  const ordersKey = ['store-orders', businessId]

  // Enlace público de seguimiento (sin cuenta) para mandarle al comprador.
  const trackingUrlFor = (order) => (slug ? orderTrackingUrl(window.location.origin, slug, order.tracking_token) : null)
  const copyTrackingLink = async (order) => {
    try {
      await navigator.clipboard.writeText(trackingUrlFor(order))
      notify.success('Enlace de seguimiento copiado')
    } catch {
      notify.error('No se pudo copiar el enlace')
    }
  }

  const ordersQuery = useQuery({
    queryKey: ordersKey,
    queryFn: () => listStoreOrders(businessId),
    enabled: Boolean(businessId),
  })

  const statusMutation = useMutation({
    mutationFn: ({ orderId, status }) =>
      status === 'accepted' ? acceptStoreOrder(orderId) : rejectStoreOrder(orderId),
    onSuccess: (_data, { status }) => {
      queryClient.invalidateQueries({ queryKey: ordersKey })
      if (status === 'accepted') {
        // La venta tocó stock y finanzas: refresca esas vistas.
        queryClient.invalidateQueries({ queryKey: ['store-products', businessId] })
        queryClient.invalidateQueries({ queryKey: ['dashboard'] })
        queryClient.invalidateQueries({ queryKey: ['transactions'] })
        queryClient.invalidateQueries({ queryKey: ['products'] })
        queryClient.invalidateQueries({ queryKey: ['accounts'] })
        notify.success('Pedido aceptado', {
          description: 'La venta se registró en Finanzas y se descontó del stock.',
        })
      } else {
        notify.success('Pedido rechazado')
      }
    },
    onError: (err) => notify.error(getSupabaseErrorMessage(err)),
  })

  const [notifPermission, setNotifPermission] = useState(
    supportsNotifications ? Notification.permission : 'denied',
  )

  const { available: centerAvailable } = useNotifications()
  const centerAvailableRef = useRef(centerAvailable)
  useEffect(() => {
    centerAvailableRef.current = centerAvailable
  }, [centerAvailable])

  // Realtime: recarga la lista y avisa al llegar un pedido de la tienda, sin F5.
  useEffect(() => {
    if (!businessId) return
    const channel = supabase
      .channel(`store-orders-${businessId}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'catalog_orders', filter: `business_id=eq.${businessId}` },
        (payload) => {
          if (payload.new?.source !== 'tienda') return
          queryClient.invalidateQueries({ queryKey: ['store-orders', businessId] })
          const name = payload.new?.customer_name || 'Un cliente'
          // Con el centro de notificaciones el aviso en pantalla (toast + campana) lo da él;
          // aquí queda el aviso nativo del navegador y, sin el centro, el toast de siempre.
          if (supportsNotifications && Notification.permission === 'granted') {
            new Notification('Nuevo pedido en tu tienda', { body: `${name} quiere hacer un pedido` })
          } else if (!centerAvailableRef.current) {
            notify.info('Nuevo pedido recibido', { description: name })
          }
        },
      )
      .subscribe()
    return () => { supabase.removeChannel(channel) }
  }, [businessId, queryClient])

  const requestNotifPermission = async () => {
    if (!supportsNotifications) return
    const perm = await Notification.requestPermission()
    setNotifPermission(perm)
    if (perm === 'granted') notify.success('Notificaciones activadas')
  }

  const notifBanner = supportsNotifications && notifPermission !== 'granted' ? (
    <div className="flex items-center justify-between gap-3 rounded-lg border border-dashed p-3">
      <div className="flex min-w-0 items-center gap-2 text-sm">
        <Bell className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="text-muted-foreground">
          {notifPermission === 'denied'
            ? 'Notificaciones bloqueadas en este navegador.'
            : 'Recibe un aviso al llegar un pedido.'}
        </span>
      </div>
      {notifPermission !== 'denied' && (
        <Button size="sm" variant="outline" className="shrink-0" onClick={requestNotifPermission}>Activar</Button>
      )}
    </div>
  ) : null

  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('pending')
  const [page, setPage] = useState(1)
  const listTopRef = useRef(null)
  const [expanded, setExpanded] = useState(() => new Set())

  const toggleExpanded = useCallback((id) => {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  const orders = useMemo(() => ordersQuery.data || [], [ordersQuery.data])
  const counts = useMemo(() => countOrdersByFilter(orders), [orders])

  useEffect(() => {
    const orderId = parseDeepLinkId(location.hash, 'pedido')
    if (!orderId) return
    setExpanded((prev) => new Set(prev).add(orderId))
    const order = orders.find((o) => String(o.id) === String(orderId))
    if (!order) return
    if (order.status === 'pending') setStatusFilter('pending')
    else setStatusFilter('all')
  }, [location.hash, orders])

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase().replace(/^#/, '')
    const now = Date.now()
    return orders.filter((order) => {
      if (!matchesOrderFilter(order, statusFilter, now)) return false
      if (!term) return true
      return (
        String(order.order_number ?? '').includes(term)
        || (order.customer_name || '').toLowerCase().includes(term)
        || (order.customer_contact || '').toLowerCase().includes(term)
      )
    })
  }, [orders, search, statusFilter])

  const pageData = useMemo(() => paginate(filtered, page, ORDERS_PAGE_SIZE), [filtered, page])
  const goToPage = (next) => {
    setPage(next)
    listTopRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' })
  }

  if (ordersQuery.isLoading) {
    return <p className="text-sm text-muted-foreground">Cargando pedidos…</p>
  }

  if (ordersQuery.isError) {
    return (
      <div className="space-y-2">
        <p className="text-sm text-destructive">No se pudieron cargar los pedidos.</p>
        <Button variant="outline" size="sm" onClick={() => ordersQuery.refetch()}>Reintentar</Button>
      </div>
    )
  }

  if (!ordersQuery.data?.length) {
    return (
      <div className="space-y-4">
        {notifBanner}
        <div className="rounded-xl border border-dashed py-12 text-center">
          <ShoppingBag className="mx-auto mb-3 h-8 w-8 text-muted-foreground/40" aria-hidden="true" />
          <p className="font-medium text-muted-foreground">Aún no hay pedidos</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Cuando un cliente envíe un pedido desde tu tienda, aparecerá aquí.
          </p>
        </div>
      </div>
    )
  }

  const isPending = statusMutation.isPending

  return (
    <div id="tienda-pedidos" className="scroll-mt-20 space-y-4">
      {notifBanner}

      {/* Buscador */}
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input
          value={search}
          onChange={(e) => { setSearch(e.target.value); setPage(1) }}
          placeholder="Buscar por número, cliente o contacto…"
          className="pl-9 pr-9"
          inputMode="search"
          aria-label="Buscar pedidos"
        />
        {search && (
          <button
            type="button"
            onClick={() => { setSearch(''); setPage(1) }}
            aria-label="Limpiar búsqueda"
            className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-muted-foreground hover:bg-muted"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </div>

      {/* Filtros por estado */}
      <div className="flex flex-wrap gap-2">
        {ORDER_FILTERS.map((f) => {
          const active = statusFilter === f.value
          return (
            <button
              key={f.value}
              type="button"
              onClick={() => { setStatusFilter(f.value); setPage(1) }}
              aria-pressed={active}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${
                active
                  ? 'border-primary bg-primary text-primary-foreground'
                  : 'border-border bg-background text-muted-foreground hover:bg-muted'
              }`}
            >
              {f.label}
              <span className={`tabular-nums ${active ? 'text-primary-foreground/80' : 'text-muted-foreground/70'}`}>
                {counts[f.value]}
              </span>
            </button>
          )
        })}
      </div>

      <p className="text-xs text-muted-foreground">
        Los pedidos aceptados o no aceptados pasan solos a «Archivadas» a los {ARCHIVE_AFTER_DAYS} días.
        No se borran: siguen en «Archivadas» y en «Todos».
      </p>

      {/* Lista de pedidos */}
      <div ref={listTopRef} className="scroll-mt-20" />
      {filtered.length === 0 ? (
        <div className="rounded-xl border border-dashed py-10 text-center text-sm text-muted-foreground">
          {search.trim()
            ? 'No hay pedidos que coincidan con la búsqueda.'
            : statusFilter === 'pending'
              ? 'No tienes pedidos pendientes. ¡Todo al día!'
              : statusFilter === 'archived'
                ? 'Aún no hay pedidos archivados.'
                : 'No hay pedidos en esta lista.'}
        </div>
      ) : (
        <div className="divide-y rounded-xl border">
          {pageData.items.map((order) => {
            const statusInfo = ORDER_STATUS[order.status] || ORDER_STATUS.pending
            const isOpen = expanded.has(order.id)
            const totals = orderTotals(order)
            const count = order.items?.length || 0
            return (
              <div key={order.id} id={`pedido-${order.id}`} className="scroll-mt-20">
                <button
                  type="button"
                  onClick={() => toggleExpanded(order.id)}
                  aria-expanded={isOpen}
                  className="flex w-full items-center gap-3 p-3 text-left transition-colors hover:bg-muted/50 sm:p-4"
                >
                  <span className="flex h-11 min-w-[2.75rem] shrink-0 items-center justify-center rounded-xl bg-primary px-2 text-base font-bold tabular-nums text-primary-foreground">
                    #{order.order_number ?? '—'}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{order.customer_name}</span>
                    <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                      {order.customer_contact} · {orderTimeAgo(order.created_at)} · {count} art.
                    </span>
                  </span>
                  {totals.length > 0 && (
                    <span className="shrink-0 text-right leading-tight">
                      <span className="block text-[10px] font-medium uppercase tracking-wide text-muted-foreground">Total pagado</span>
                      {totals.map((t) => (
                        <span key={t} className="block text-base font-extrabold tabular-nums sm:text-lg">{t}</span>
                      ))}
                    </span>
                  )}
                  <Badge variant={statusInfo.variant} className="shrink-0">{statusInfo.label}</Badge>
                  <ChevronDown
                    className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${isOpen ? 'rotate-180' : ''}`}
                    aria-hidden="true"
                  />
                </button>

                {isOpen && (
                  <div className="space-y-3 border-t bg-muted/20 px-3 pb-4 pt-3 sm:px-4">
                    <p className="text-xs text-muted-foreground">
                      {new Date(order.created_at).toLocaleString('es-CU')}
                    </p>
                    <ul className="space-y-1 text-sm">
                      {order.items.map((item, i) => (
                        <li key={`${order.id}-${i}`} className="flex flex-wrap justify-between gap-x-3">
                          <span className="min-w-0 break-words">
                            {Number(Number(item.quantity).toFixed(3))} {Number(item.quantity) === 1
                              ? stockUnitShort(item.stock_unit)
                              : stockUnitPlural(item.stock_unit)} · {item.product_name}
                            {item.list_price != null && (
                              <span className="text-xs text-muted-foreground">
                                {' '}(oferta, antes <s>{formatCatalogPrice(item.list_price, item.currency)}</s>)
                              </span>
                            )}
                          </span>
                          <span className="shrink-0 tabular-nums">
                            {formatCatalogPrice(item.unit_price * item.quantity, item.currency)}
                          </span>
                        </li>
                      ))}
                      {orderDiscounts(order.items).map(({ currency, amount }) => (
                        <li key={`cupon-${currency}`} className="flex justify-between gap-x-3 font-medium">
                          <span className="min-w-0 break-all">Cupón {order.coupon_code}</span>
                          <span className="shrink-0 tabular-nums">−{formatCatalogPrice(amount, currency)}</span>
                        </li>
                      ))}
                    </ul>

                    {totals.length > 0 && (
                      <div className="flex items-center justify-between gap-3 rounded-lg bg-primary/10 px-3 py-2.5">
                        <span className="text-sm font-semibold">Total pagado</span>
                        <span className="text-right">
                          {totals.map((t) => (
                            <span key={t} className="block text-xl font-extrabold tabular-nums text-primary">{t}</span>
                          ))}
                        </span>
                      </div>
                    )}

                    <OrderDeliveryLine order={order} />
                    <OrderPaymentProof order={order} />
                    <OrderCourierPanel order={order} businessId={businessId} />

                    {order.notes && (
                      <p className="whitespace-pre-wrap break-words rounded-lg bg-background px-3 py-2 text-sm">
                        {order.notes}
                      </p>
                    )}

                    {order.status === 'pending' && (
                      <p className="text-xs text-muted-foreground">
                        Las unidades de este pedido están reservadas: no se ofrecen a otros clientes hasta que lo aceptes o no lo aceptes.
                      </p>
                    )}

                    {order.status === 'pending' && (
                      <div className="flex flex-col gap-2 sm:flex-row">
                        <Button
                          className="px-5 text-sm sm:flex-1"
                          loading={isPending && statusMutation.variables?.orderId === order.id && statusMutation.variables?.status === 'accepted'}
                          disabled={isPending}
                          onClick={() => statusMutation.mutate({ orderId: order.id, status: 'accepted' })}
                        >
                          <Check className="mr-2 h-4 w-4" aria-hidden="true" />
                          Aceptar
                        </Button>
                        <Button
                          variant="outline"
                          className="px-5 text-sm sm:flex-1"
                          loading={isPending && statusMutation.variables?.orderId === order.id && statusMutation.variables?.status === 'rejected'}
                          disabled={isPending}
                          onClick={() => statusMutation.mutate({ orderId: order.id, status: 'rejected' })}
                        >
                          No aceptar
                        </Button>
                      </div>
                    )}

                    {/* Contacto: ancho completo en teléfono; en tablet/desktop se ajusta al contenido y va a la derecha. */}
                    {(orderWhatsappUrl(order) || trackingUrlFor(order)) && (
                      <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
                        {trackingUrlFor(order) && (
                          <Button variant="outline" className="w-full gap-2 px-5 text-sm sm:w-auto sm:px-6"
                            onClick={() => copyTrackingLink(order)}>
                            <Link2 className="h-4 w-4" aria-hidden="true" />
                            Copiar enlace de seguimiento
                          </Button>
                        )}
                        {orderWhatsappUrl(order) && (
                          <Button variant="outline" className="w-full gap-2 px-5 text-sm sm:w-auto sm:px-6" asChild>
                            <a href={orderWhatsappUrl(order, trackingUrlFor(order))} target="_blank" rel="noreferrer">
                              <MessageCircle className="h-4 w-4" aria-hidden="true" />
                              Escribir al cliente por WhatsApp
                            </a>
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {pageData.pageCount > 1 && (
        <nav aria-label="Paginación de pedidos" className="flex items-center justify-between gap-2">
          <p className="min-w-0 text-xs text-muted-foreground" aria-live="polite">
            {pageData.from}–{pageData.to} de {pageData.total}
          </p>
          <div className="flex shrink-0 items-center gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-10 gap-1 px-3 coarse:h-11"
              disabled={pageData.page <= 1}
              onClick={() => goToPage(pageData.page - 1)}
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              Anterior
            </Button>
            <span className="min-w-[4.5rem] text-center text-xs tabular-nums text-muted-foreground">
              Pág. {pageData.page} de {pageData.pageCount}
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-10 gap-1 px-3 coarse:h-11"
              disabled={pageData.page >= pageData.pageCount}
              onClick={() => goToPage(pageData.page + 1)}
            >
              Siguiente
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
        </nav>
      )}
    </div>
  )
}

// Filas que se pintan de una vez; el buscador y los filtros miran siempre el catálogo completo.
const CATALOG_PAGE = 50

const CATALOG_FILTERS = [
  { value: 'all', label: 'Todos' },
  { value: 'warehouse', label: 'De Almacén' },
  { value: 'prepared', label: 'Elaborados' },
]

function StoreProducts({ businessId }) {
  const { hash } = useLocation()
  const { businessCurrencies } = useCurrency()
  const [uploadingId, setUploadingId] = useState(null)
  const [search, setSearch] = useState('')
  const [kind, setKind] = useState('all')
  const [visible, setVisible] = useState(CATALOG_PAGE)
  const [dialog, setDialog] = useState({ open: false, product: null })
  const fileRefs = useRef({})

  // ¿Ya está aplicada la migración de elaborados? Si no, la pantalla se ve como siempre.
  const supportQuery = useQuery({
    queryKey: ['prepared-support'],
    queryFn: supportsPreparedProducts,
    staleTime: Infinity,
  })
  const preparedSupported = supportQuery.data === true
  const productsKey = ['store-products', businessId, preparedSupported]

  const productsQuery = useQuery({
    queryKey: productsKey,
    queryFn: async () => {
      // Élite no tiene tope de productos: se leen todos, por tandas.
      const rows = await fetchAllRows(() => {
        const q = supabase
          .from('products')
          .select(preparedSupported
            ? 'id, name, category, unit_price, currency, stock, min_stock, avg_cost, stock_unit, is_for_sale, is_prepared, sale_channel, sale_quota, image_url, description'
            : 'id, name, category, unit_price, currency, stock, stock_unit, is_for_sale, sale_quota, image_url, description')
          .eq('user_id', businessId)
        // Los elaborados pausados siguen visibles aquí para poder reactivarlos.
        return preparedSupported ? q.or('is_for_sale.eq.true,is_prepared.eq.true') : q.eq('is_for_sale', true)
      })
      return rows.sort((a, b) => (a.name || '').localeCompare(b.name || '', 'es', { sensitivity: 'base' }))
    },
    enabled: Boolean(businessId) && !supportQuery.isLoading,
  })

  const descMutation = useMutation({
    mutationFn: ({ productId, description }) =>
      supabase.from('products').update({ description }).eq('id', productId).select('id').single()
        .then(({ error }) => { if (error) throw error }),
    onSuccess: () => {
      productsQuery.refetch()
      notify.success('Descripción guardada')
    },
    onError: (err) => notify.error(getSupabaseErrorMessage(err)),
  })

  const handleImageUpload = useCallback(async (product, file) => {
    if (!file) return
    setUploadingId(product.id)
    try {
      await uploadProductImage({ businessId, productId: product.id, file })
      productsQuery.refetch()
      notify.success('Foto actualizada')
    } catch (err) {
      notify.error(getSupabaseErrorMessage(err))
    } finally {
      setUploadingId(null)
    }
  }, [businessId, productsQuery])

  const products = useMemo(() => productsQuery.data || [], [productsQuery.data])
  const preparedCount = useMemo(() => products.filter(isPrepared).length, [products])
  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase()
    return products.filter((p) => {
      if (kind === 'prepared' && !isPrepared(p)) return false
      if (kind === 'warehouse' && isPrepared(p)) return false
      if (!term) return true
      return (p.name || '').toLowerCase().includes(term) || (p.category || '').toLowerCase().includes(term)
    })
  }, [products, search, kind])

  // Al buscar o filtrar se vuelve al principio de la lista.
  useEffect(() => { setVisible(CATALOG_PAGE) }, [search, kind])

  // Un aviso de la campana apunta a un producto concreto (#producto-ID): que esté pintado al llegar.
  const linkedId = parseDeepLinkId(hash, 'producto')
  useEffect(() => {
    const index = linkedId ? products.findIndex((p) => String(p.id) === linkedId) : -1
    if (index >= 0) setVisible((n) => Math.max(n, index + 1))
  }, [linkedId, products])

  const openCreate = () => setDialog({ open: true, product: null })
  const openEdit = (product) => setDialog({ open: true, product })

  if (productsQuery.isLoading || supportQuery.isLoading) return <p className="text-sm text-muted-foreground">Cargando productos…</p>
  if (productsQuery.isError) return <p className="text-sm text-destructive">Error al cargar productos.</p>

  const addButton = preparedSupported ? (
    <Button type="button" className="w-full sm:w-auto" onClick={openCreate}>
      <Plus className="h-4 w-4" aria-hidden="true" />
      Producto elaborado
    </Button>
  ) : null

  const dialogNode = preparedSupported ? (
    <PreparedProductDialog
      open={dialog.open}
      onOpenChange={(open) => setDialog((d) => ({ ...d, open }))}
      product={dialog.product}
      businessId={businessId}
      currencies={businessCurrencies || []}
      productsKey={productsKey}
    />
  ) : null

  if (!productsQuery.data?.length) {
    return (
      <div className="space-y-4">
        {addButton && <div className="flex justify-end">{addButton}</div>}
        <div className="rounded-xl border border-dashed py-12 text-center">
          <Package className="mx-auto mb-3 h-8 w-8 text-muted-foreground/40" aria-hidden="true" />
          <p className="font-medium text-muted-foreground">Sin productos para venta</p>
          <p className="mx-auto mt-1 max-w-sm px-4 text-sm text-muted-foreground">
            {preparedSupported
              ? <>Agrega un <strong>producto elaborado</strong> (café, comida) o activa <strong>para venta</strong> en Almacén.</>
              : <>Activa <strong>para venta</strong> en Almacén para que aparezcan aquí.</>}
          </p>
        </div>
        {dialogNode}
      </div>
    )
  }

  return (
    <div className="space-y-4">
      {/* Buscador + alta */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar producto o categoría…"
            className="h-11 pl-9 pr-9"
            inputMode="search"
            aria-label="Buscar productos"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              aria-label="Limpiar búsqueda"
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-muted-foreground hover:bg-muted"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>
        {addButton}
      </div>

      {preparedSupported && (preparedCount > 0 || kind !== 'all') && (
        <div className="flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label="Tipo de producto">
          {CATALOG_FILTERS.map((f) => (
            <button
              key={f.value}
              type="button"
              role="tab"
              aria-selected={kind === f.value}
              onClick={() => setKind(f.value)}
              className={`h-9 shrink-0 rounded-full border px-3.5 text-sm font-medium transition-colors ${
                kind === f.value
                  ? 'border-primary bg-primary/15 font-semibold text-foreground'
                  : 'border-input text-muted-foreground hover:bg-muted'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      )}

      <p className="text-sm text-muted-foreground">
        {search || kind !== 'all'
          ? `${filtered.length} de ${products.length} producto${products.length !== 1 ? 's' : ''}`
          : `${products.length} producto${products.length !== 1 ? 's' : ''} en el catálogo`}
      </p>

      {filtered.length === 0 ? (
        <div className="rounded-xl border border-dashed py-10 text-center text-sm text-muted-foreground">
          Ningún producto coincide con la búsqueda.
        </div>
      ) : (
        <div className="divide-y rounded-xl border">
          {filtered.slice(0, visible).map((product) => {
            const prepared = isPrepared(product)
            const paused = prepared && product.is_for_sale === false
            const stock = Number(product.stock) || 0
            const unit = stock === 1 ? stockUnitShort(product.stock_unit) : stockUnitPlural(product.stock_unit)
            const quota = saleQuotaStatus(product)
            const hasQuota = quota.kind !== 'unset' && quota.kind !== 'none'
            return (
              <div key={product.id} id={`producto-${product.id}`} className={`scroll-mt-20 flex gap-3 p-3 sm:gap-4 sm:p-4 ${paused ? 'opacity-70' : ''}`}>
                {/* Foto */}
                <div
                  className="relative shrink-0 cursor-pointer overflow-hidden rounded-lg border bg-muted"
                  style={{ width: 72, height: 72 }}
                  onClick={() => fileRefs.current[product.id]?.click()}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => e.key === 'Enter' && fileRefs.current[product.id]?.click()}
                  aria-label={`Cambiar foto de ${product.name}`}
                >
                  {product.image_url ? (
                    <img
                      src={product.image_url}
                      alt={product.name}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full flex-col items-center justify-center gap-1 text-muted-foreground">
                      <Image className="h-5 w-5" aria-hidden="true" />
                      <span className="text-[10px]">Añadir</span>
                    </div>
                  )}
                  {uploadingId === product.id && (
                    <div className="absolute inset-0 flex items-center justify-center bg-background/70">
                      <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                    </div>
                  )}
                  <input
                    ref={(el) => { fileRefs.current[product.id] = el }}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="hidden"
                    onChange={(e) => handleImageUpload(product, e.target.files?.[0])}
                  />
                </div>

                {/* Info + descripción */}
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <p className="min-w-0 break-words font-medium">{product.name}</p>
                    <div className="flex shrink-0 items-center gap-1">
                      <p className="text-sm font-semibold tabular-nums">
                        {formatCatalogPrice(product.unit_price, product.currency)}
                      </p>
                      {prepared && <PreparedEditButton product={product} onEdit={openEdit} />}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {prepared && (
                      <span className="inline-flex items-center rounded-full border border-primary/40 bg-primary/15 px-2 py-0.5 text-[11px] font-medium text-foreground">
                        Elaborado
                      </span>
                    )}
                    {product.category && (
                      <span className="text-xs text-muted-foreground">{product.category}</span>
                    )}
                    {prepared && (
                      <span className="text-xs text-muted-foreground">
                        · {paused ? 'Pausado' : saleChannelLabel(product.sale_channel)}
                      </span>
                    )}
                    {!prepared && (
                      <span
                        className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ${
                          quota.offered > 0 ? 'bg-muted text-muted-foreground' : 'bg-destructive/10 text-destructive'
                        }`}
                      >
                        {stock <= 0
                          ? 'Sin stock'
                          : !hasQuota
                            ? `Stock: ${stock} ${unit}`
                            : quota.offered > 0
                              ? `En la tienda: ${quota.offered} de ${stock} ${unit}`
                              : 'Cupo de venta agotado'}
                      </span>
                    )}
                  </div>
                  {prepared && (
                    <PreparedCounterEditor product={product} businessId={businessId} productsKey={productsKey} />
                  )}
                  <DescriptionInline
                    productId={product.id}
                    initial={product.description || ''}
                    onSave={(description) => descMutation.mutate({ productId: product.id, description })}
                    saving={descMutation.isPending && descMutation.variables?.productId === product.id}
                  />
                </div>
              </div>
            )
          })}
        </div>
      )}
      {filtered.length > visible && (
        <div className="flex flex-col items-center gap-2">
          <p className="text-xs text-muted-foreground">Mostrando {visible} de {filtered.length}</p>
          <Button
            type="button"
            variant="outline"
            className="h-11 w-full sm:w-auto"
            onClick={() => setVisible((n) => n + CATALOG_PAGE)}
          >
            Mostrar más productos
          </Button>
        </div>
      )}
      {dialogNode}
    </div>
  )
}

function DescriptionInline({ productId, initial, onSave, saving }) {
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState(initial)

  useEffect(() => { setValue(initial) }, [initial])

  if (!editing) {
    return (
      <button
        type="button"
        className="text-left text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
        onClick={() => setEditing(true)}
      >
        {initial ? initial.slice(0, 80) + (initial.length > 80 ? '…' : '') : '+ Añadir descripción'}
      </button>
    )
  }

  return (
    <div className="flex gap-2">
      <textarea
        autoFocus
        rows={2}
        maxLength={300}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        className="flex-1 resize-none rounded-md border bg-background px-2.5 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-ring"
        placeholder="Describe el producto…"
      />
      <div className="flex flex-col gap-1">
        <button
          type="button"
          disabled={saving}
          className="rounded-md bg-primary p-1 text-primary-foreground disabled:opacity-50"
          onClick={() => { onSave(value.trim()); setEditing(false) }}
          aria-label="Guardar descripción"
        >
          {saving ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" /> : <Check className="h-3 w-3" aria-hidden="true" />}
        </button>
        <button
          type="button"
          className="rounded-md p-1 text-muted-foreground hover:bg-muted"
          onClick={() => { setValue(initial); setEditing(false) }}
          aria-label="Cancelar"
        >
          <X className="h-3 w-3" aria-hidden="true" />
        </button>
      </div>
    </div>
  )
}

// Pestañas de Sitio Web. El formulario vive aquí (una sola vez) para que lo escrito en el
// asistente o en Ajustes no se pierda al cambiar de pestaña.
// `limited` = plan Negocio: solo lo que necesita el Mostrador (Catálogo + cajas). Publicar la
// tienda, el asistente y los pedidos web siguen siendo del plan Élite.
export function StoreWorkspace({ businessId, settings, storeUrl, onSaved, limited = false }) {
  const [searchParams, setSearchParams] = useSearchParams()
  const setupPending = !limited && isSetupPending(settings)
  const activeTab = resolveStoreTab(searchParams.get('tab'), { setupPending, limited })
  const changeTab = useCallback((tab) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev)
      next.set('tab', resolveStoreTab(tab, { setupPending, limited }))
      return next
    }, { replace: true })
  }, [setSearchParams, setupPending, limited])

  const sf = useStoreSettingsForm({ businessId, settings, onSaved })
  const publish = usePublishStore({ businessId, settings, onSaved })

  // Ofertas y cupones: con la tienda publicada (Élite). Con cuatro pestañas, en teléfonos estrechos
  // se quitan los iconos para que quepan en una sola fila.
  const showOffers = !limited && !setupPending
  const tabClass = cn(
    'min-h-11 flex-1 gap-1.5 sm:flex-none',
    showOffers && 'px-1.5 sm:px-3 max-[430px]:[&>svg]:hidden',
  )

  return (
    <Tabs value={activeTab} onValueChange={changeTab} className="space-y-5">
      {limited && <PendingWebOrdersNotice />}
      {limited && <NegocioStoreNotice />}
      <TabsList className="h-auto w-full flex-wrap sm:w-auto">
        {setupPending && (
          <TabsTrigger value="setup" className={tabClass}>
            <Rocket className="h-3.5 w-3.5" aria-hidden="true" />
            Asistente
          </TabsTrigger>
        )}
        {!limited && (
          <TabsTrigger value="orders" className={tabClass}>
            <ShoppingBag className="h-3.5 w-3.5" aria-hidden="true" />
            Pedidos
          </TabsTrigger>
        )}
        <TabsTrigger value="products" className={tabClass}>
          <Package className="h-3.5 w-3.5" aria-hidden="true" />
          Catálogo
        </TabsTrigger>
        {showOffers && (
          <TabsTrigger value="offers" className={tabClass}>
            <Tag className="h-3.5 w-3.5" aria-hidden="true" />
            Ofertas
          </TabsTrigger>
        )}
        <TabsTrigger value="settings" className={tabClass}>
          <Settings className="h-3.5 w-3.5" aria-hidden="true" />
          Ajustes
        </TabsTrigger>
      </TabsList>

      {setupPending && (
        <TabsContent value="setup">
          <StoreSetupWizard sf={sf} publish={publish} productsSlot={<StoreProducts businessId={businessId} />} />
        </TabsContent>
      )}

      {!limited && (
        <TabsContent value="orders">
          <StoreOrders businessId={businessId} slug={settings?.catalog_slug || null} />
        </TabsContent>
      )}

      <TabsContent value="products">
        <StoreProducts businessId={businessId} />
      </TabsContent>

      {showOffers && (
        <TabsContent value="offers">
          <OffersTab businessId={businessId} storeUrl={storeUrl} />
        </TabsContent>
      )}

      <TabsContent value="settings">
        <StoreSettingsTab sf={sf} publish={publish} storeUrl={storeUrl} limited={limited} />
      </TabsContent>
    </Tabs>
  )
}

export default function MiTiendaPage() {
  const { businessId, isOwner } = useBusiness()
  const { subscription } = useSubscription()
  const queryClient = useQueryClient()
  const settingsKey = ['store-settings', businessId]

  const isElite = subscription?.plan_id === 'ultra'
  // Negocio entra solo a Catálogo y cajas (lo que usa el Mostrador).
  const isNegocio = subscription?.plan_id === 'premium'
  const canOpen = isElite || isNegocio

  // Sin Élite la tienda está cerrada, pero lo que quedó pendiente se resuelve aquí. Una vez
  // abierta, la lista se queda en pantalla aunque se resuelva el último pedido.
  const pendingQuery = usePendingWebOrders()
  const [showPending, setShowPending] = useState(false)
  if (!showPending && pendingQuery.data > 0) setShowPending(true)

  const settingsQuery = useQuery({
    queryKey: settingsKey,
    queryFn: () => getStoreSettings(businessId),
    enabled: Boolean(businessId && (canOpen || showPending)),
  })

  const handleSettingsSaved = useCallback((data) => {
    queryClient.setQueryData(settingsKey, (prev) => ({ ...prev, ...data }))
  }, [queryClient, settingsKey])

  if (!isOwner) {
    return (
      <div className="flex h-64 items-center justify-center text-center px-4">
        <p className="text-muted-foreground">Solo el propietario puede gestionar la tienda.</p>
      </div>
    )
  }

  if (!isElite && showPending) {
    return <ClosedStoreOrders businessId={businessId} slug={settingsQuery.data?.catalog_slug || null} />
  }
  if (!isElite && pendingQuery.isLoading) {
    return (
      <div className="flex h-40 items-center justify-center" role="status" aria-label="Cargando">
        <Loader2 className="h-7 w-7 animate-spin text-muted-foreground" aria-hidden="true" />
      </div>
    )
  }

  // Negocio no tiene web: su catálogo y cajas se gestionan dentro del Mostrador.
  if (isNegocio) return <Navigate to="/mostrador/ajustes" replace />
  if (!canOpen) return <EliteUpsell />

  const settings = settingsQuery.data
  const storeUrl = isElite && settings?.store_enabled && settings?.catalog_slug
    ? `${window.location.origin}/tienda/${settings.catalog_slug}`
    : null

  return (
    <div className="space-y-6 animate-in fade-in duration-500">
      {/* Encabezado */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="flex items-center gap-3 text-2xl font-bold tracking-tight sm:text-3xl">
          <div className="rounded-lg bg-primary/10 p-2">
            <Store className="h-8 w-8 text-primary" aria-hidden="true" />
          </div>
          Sitio Web
        </h1>
        {storeUrl && (
          <Button variant="outline"  asChild>
            <a href={storeUrl} target="_blank" rel="noreferrer" className="gap-2">
              <ExternalLink className="h-4 w-4" aria-hidden="true" />
              Ver tienda pública
            </a>
          </Button>
        )}
      </div>

      {settingsQuery.isLoading ? (
        <div className="flex h-40 items-center justify-center">
          <Loader2 className="h-7 w-7 animate-spin text-muted-foreground" aria-hidden="true" />
        </div>
      ) : settings ? (
        <StoreWorkspace businessId={businessId} settings={settings} storeUrl={storeUrl} onSaved={handleSettingsSaved} limited={!isElite} />
      ) : (
        <p className="rounded-md bg-muted/40 px-4 py-6 text-center text-sm text-muted-foreground">
          No se pudo cargar la configuración de la tienda. Recarga la página para intentarlo de nuevo.
        </p>
      )}
    </div>
  )
}

/**
 * Ajustes del Mostrador (plan Negocio): catálogo y cajas, DENTRO del Mostrador y SOLO para el
 * titular. Un Cajero (pos.use, no titular) nunca llega aquí. Élite configura esto en el Sitio Web.
 */
export function MostradorAjustesPage() {
  const { businessId, isOwner } = useBusiness()
  const { subscription } = useSubscription()
  const queryClient = useQueryClient()
  const settingsKey = ['store-settings', businessId]

  const isElite = subscription?.plan_id === 'ultra'
  const isNegocio = subscription?.plan_id === 'premium'

  const settingsQuery = useQuery({
    queryKey: settingsKey,
    queryFn: () => getStoreSettings(businessId),
    enabled: Boolean(businessId && isOwner && (isNegocio || isElite)),
  })

  const handleSettingsSaved = useCallback((data) => {
    queryClient.setQueryData(settingsKey, (prev) => ({ ...prev, ...data }))
  }, [queryClient, settingsKey])

  if (!isOwner) {
    return (
      <div className="flex h-64 items-center justify-center text-center px-4">
        <p className="text-muted-foreground">Solo el propietario puede configurar el Mostrador.</p>
      </div>
    )
  }
  // Negocio y Élite configuran aquí las cajas y el catálogo del Mostrador (config separada
  // de la del Sitio Web). Inicial no tiene Mostrador.
  if (!isNegocio && !isElite) return <Navigate to="/mostrador" replace />

  const settings = settingsQuery.data

  return (
    <div className="space-y-6 animate-in fade-in duration-500">
      <div className="flex flex-col gap-2">
        <Button variant="ghost" size="sm" className="-ml-2 w-fit gap-1.5 text-muted-foreground" asChild>
          <Link to="/mostrador">
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            Volver al Mostrador
          </Link>
        </Button>
        <h1 className="flex items-center gap-3 text-2xl font-bold tracking-tight sm:text-3xl">
          <div className="rounded-lg bg-primary/10 p-2">
            <Settings className="h-8 w-8 text-primary" aria-hidden="true" />
          </div>
          Ajustes del Mostrador
        </h1>
      </div>

      {settingsQuery.isLoading ? (
        <div className="flex h-40 items-center justify-center">
          <Loader2 className="h-7 w-7 animate-spin text-muted-foreground" aria-hidden="true" />
        </div>
      ) : settings ? (
        <StoreWorkspace businessId={businessId} settings={settings} storeUrl={null} onSaved={handleSettingsSaved} limited />
      ) : (
        <p className="rounded-md bg-muted/40 px-4 py-6 text-center text-sm text-muted-foreground">
          No se pudo cargar la configuración. Recarga la página para intentarlo de nuevo.
        </p>
      )}
    </div>
  )
}
