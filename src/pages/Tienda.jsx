import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useParams } from 'react-router-dom'
import {
  ArrowRight, BadgeCheck, CheckCircle2, Clock, Facebook,
  Image as ImageIcon, Instagram, Mail, MapPin, MessageCircle, Minus, Phone,
  Copy, CreditCard, PackageSearch, Plus, Search, ShoppingBag, Store, Truck, Wallet, X,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import WeightStepper from '@/components/tienda/WeightStepper'
import ProofCapture from '@/components/common/ProofCapture'
import PhoneCuInput from '@/components/common/PhoneCuInput'
import { toStoredPhone } from '@/utils/phoneCu'
import CouponField from '@/components/tienda/CouponField'
import StorePrice, { OfferBadge } from '@/components/tienda/StorePrice'
import { getStore, quoteStoreOrder, submitStoreOrder, uploadPaymentProof } from '@/services/store'
import { cartItemsKey, expectedTotals, offersFirst, quoteTotals } from '@/utils/storeOffers'
import {
  buildOrderPayment, cartCurrencies, methodFor, missingProofCurrencies, paymentWhatsappLines, transferCurrencies,
} from '@/utils/storePayments'
import { formatCardNumber } from '@/utils/storeSettingsForm'
import {
  describeCartChanges, formatStoreQty, isAtMax, isMeasureProduct, lowStockLabel, lowStockQty, productMaxQty,
  reconcileCart, storeOrderErrorMessage,
} from '@/utils/storeStock'
import { generateStorePalette } from '@/utils/storeColorPalette'
import { formatCatalogPrice, summarizeCatalogCart } from '@/utils/publicCatalog'
import { buildDeliverySummary, cartTotals } from '@/utils/cartDelivery'
import { stockUnitPlural, stockUnitShort } from '@/utils/stockUnit'
import { getSupabaseErrorMessage, notify } from '@/services/notifications'
import { myOrdersPath, orderTrackingPath, orderTrackingUrl, readMyOrders, rememberOrder } from '@/utils/myOrders'

/* ── Helpers ──────────────────────────────────────────────────────────── */

// Texto legible (blanco o tinta) sobre el color de acento, según luminancia.
function readableOnAccent(hex) {
  const h = String(hex || '').replace('#', '')
  if (h.length !== 6) return '#ffffff'
  const toLin = (v) => {
    const c = parseInt(v, 16) / 255
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
  }
  const L = 0.2126 * toLin(h.slice(0, 2)) + 0.7152 * toLin(h.slice(2, 4)) + 0.0722 * toLin(h.slice(4, 6))
  return L > 0.42 ? '#1c1917' : '#ffffff'
}

function mapEmbedUrl(lat, lng) {
  const d = 0.01
  return (
    `https://www.openstreetmap.org/export/embed.html` +
    `?bbox=${(lng - d).toFixed(5)},${(lat - d).toFixed(5)},${(lng + d).toFixed(5)},${(lat + d).toFixed(5)}` +
    `&layer=mapnik&marker=${lat},${lng}`
  )
}

/* ── Reveal al entrar en viewport ─────────────────────────────────────── */

function RevealOnView({ children, className, delay = 0, as: Tag = 'div' }) {
  const ref = useRef(null)
  const [shown, setShown] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const io = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) { setShown(true); io.disconnect() }
      })
    }, { threshold: 0.12, rootMargin: '0px 0px -40px 0px' })
    io.observe(el)
    return () => io.disconnect()
  }, [])
  return (
    <Tag
      ref={ref}
      className={cn(className, shown ? 'tienda-reveal' : 'tienda-rise')}
      style={shown && delay ? { animationDelay: `${delay}ms` } : undefined}
    >
      {children}
    </Tag>
  )
}

/* ── Drawer lateral (slide-over, no modal centrado) ───────────────────── */

function SideDrawer({ open, onClose, label, children }) {
  useEffect(() => {
    if (!open) return
    const onKey = (e) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = prev
    }
  }, [open, onClose])

  return (
    <div className={cn('fixed inset-0 z-50', !open && 'pointer-events-none')} aria-hidden={!open}>
      <div
        className={cn('absolute inset-0 bg-stone-900/40 transition-opacity duration-300', open ? 'opacity-100' : 'opacity-0')}
        onClick={onClose}
      />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={label}
        className={cn(
          'tienda-surface absolute right-0 top-0 flex h-full w-full max-w-md flex-col shadow-2xl transition-transform duration-300 ease-out',
          open ? 'translate-x-0' : 'translate-x-full',
        )}
      >
        {children}
      </aside>
    </div>
  )
}

/* ── Stepper de cantidad inline ───────────────────────────────────────── */

function Stepper({ quantity, max, onChange, size = 'md', ariaName }) {
  const dim = size === 'sm' ? 'h-8 w-8' : 'h-9 w-9'
  return (
    <div className="inline-flex items-center gap-1">
      <button
        type="button"
        className={cn('tienda-btn-outline flex items-center justify-center', dim)}
        aria-label={`Quitar uno de ${ariaName}`}
        onClick={() => onChange(quantity - 1)}
      >
        <Minus className="h-4 w-4" aria-hidden="true" />
      </button>
      <span className="w-7 text-center text-sm font-semibold tabular-nums" aria-live="polite">{quantity}</span>
      <button
        type="button"
        className={cn('tienda-btn-outline flex items-center justify-center disabled:cursor-not-allowed disabled:opacity-40', dim)}
        aria-label={quantity >= max ? `Máximo disponible de ${ariaName}` : `Añadir uno de ${ariaName}`}
        aria-disabled={quantity >= max}
        disabled={quantity >= max}
        onClick={() => onChange(quantity + 1)}
      >
        <Plus className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  )
}

/* ── Imagen de producto con placeholder digno ─────────────────────────── */

function ProductImage({ src, alt, rounded = 'rounded-t-2xl' }) {
  if (src) {
    return (
      <div className={cn('aspect-square overflow-hidden', rounded)}>
        <img src={src} alt={alt} loading="lazy" className="tienda-zoom h-full w-full object-cover" />
      </div>
    )
  }
  return (
    <div className={cn('tienda-accent-soft flex aspect-square items-center justify-center', rounded)}>
      <ImageIcon className="h-9 w-9 opacity-40" style={{ color: 'var(--store-accent)' }} aria-hidden="true" />
    </div>
  )
}

/* ── Cantidad por peso (kg, lb, litro): ver components/tienda/WeightStepper ── */

// Elige el control según el producto: por peso (a granel) o el stepper de enteros de siempre.
function QtyControl({ product, quantity, onChange, size = 'md', className }) {
  const max = productMaxQty(product)
  if (isMeasureProduct(product)) {
    return (
      <WeightStepper
        quantity={quantity}
        max={max}
        size={size}
        ariaName={product.name}
        unit={stockUnitShort(product.stock_unit)}
        className={className}
        onChange={onChange}
      />
    )
  }
  return <Stepper quantity={quantity} max={max} size={size} ariaName={product.name} onChange={onChange} />
}

// Filtro «Ofertas» junto a las categorías (ninguna categoría real empieza por ese signo).
const OFFERS_FILTER = '\u0000ofertas'

/* ── Tarjeta de producto ──────────────────────────────────────────────── */

// Aviso pequeño bajo el stepper: «Máximo disponible» al tope real y, si no,
// «Quedan N» cuando queda poco. Nunca expone el stock completo.
function StockHint({ product, quantity, className }) {
  if (isAtMax(product, quantity)) {
    return <p className={cn('text-[11px] font-medium text-amber-600', className)} role="status">Máximo disponible</p>
  }
  const low = lowStockQty(product)
  if (low != null) {
    return (
      <p className={cn('text-[11px] font-medium text-amber-600', className)}>
        {lowStockLabel(product)}
      </p>
    )
  }
  return null
}

function ProductCard({ product, quantity, onAdd, onChange, onOpen }) {
  const soldOut = Boolean(product.sold_out)
  const lowQty = lowStockQty(product)
  const maxQty = productMaxQty(product)

  return (
    <article
      className="tienda-card tienda-card-hover group flex h-full cursor-pointer flex-col overflow-hidden"
      onClick={() => onOpen(product)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => { if (e.key === 'Enter') onOpen(product) }}
      aria-label={`Ver ${product.name}`}
    >
      <div className="relative">
        <ProductImage src={product.image_url} alt={product.name} />
        {soldOut ? (
          <span className="absolute left-2 top-2 rounded-full bg-stone-900/85 px-2.5 py-1 text-[11px] font-semibold text-white">
            Agotado
          </span>
        ) : lowQty != null && (
          <span className="tienda-highlight-bg absolute left-2 top-2 rounded-full px-2.5 py-1 text-[11px] font-semibold">
            {lowStockLabel(product)}
          </span>
        )}
        <OfferBadge product={product} className="absolute right-2 top-2" />
      </div>

      <div className="flex flex-1 flex-col gap-1.5 p-3 sm:p-3.5">
        {product.category && (
          <p className="tienda-muted truncate text-[11px] font-medium uppercase tracking-wide">{product.category}</p>
        )}
        <h3 className="tienda-ink line-clamp-2 text-[15px] font-semibold leading-snug">{product.name}</h3>
        <StorePrice product={product} />

        <div className="mt-auto pt-2" onClick={(e) => e.stopPropagation()}>
          {quantity > 0 ? (
            <div>
              {isMeasureProduct(product) ? (
                <QtyControl product={product} quantity={quantity} size="sm" onChange={(q) => onChange(product, q)} />
              ) : (
                <div className="flex items-center justify-between">
                  <Stepper
                    quantity={quantity}
                    max={maxQty}
                    size="sm"
                    ariaName={product.name}
                    onChange={(q) => onChange(product, q)}
                  />
                  <span className="tienda-accent text-xs font-semibold">En carrito</span>
                </div>
              )}
              {isAtMax(product, quantity) && (
                <p className="mt-1 text-[11px] font-medium text-amber-600" role="status">Máximo disponible</p>
              )}
            </div>
          ) : (
            <button
              type="button"
              className="tienda-btn flex h-9 w-full items-center justify-center gap-1.5 text-sm disabled:opacity-50"
              disabled={soldOut}
              onClick={() => onAdd(product)}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Añadir
            </button>
          )}
        </div>
      </div>
    </article>
  )
}

/* ── Cinta publicitaria ───────────────────────────────────────────────── */

function TickerBelt({ text }) {
  const items = useMemo(
    () => (text || '').split('\n').map((s) => s.trim()).filter(Boolean),
    [text],
  )
  if (!items.length) return null

  const duration = Math.max(12, items.reduce((acc, s) => acc + s.length, 0) * 0.28)
  const all = [...items, ...items]

  return (
    <div className="tienda-accent-bg overflow-hidden">
      <style>{`@keyframes tienda-ticker{from{transform:translateX(0)}to{transform:translateX(-50%)}}`}</style>
      <div
        className="inline-flex whitespace-nowrap py-2.5"
        style={{ animation: `tienda-ticker ${duration}s linear infinite` }}
      >
        {all.map((item, i) => (
          <span key={i} className="inline-flex shrink-0 items-center gap-4 px-6 text-sm font-medium" style={{ color: 'var(--store-on-accent)' }}>
            <span aria-hidden="true" style={{ opacity: 0.6 }}>&#9670;</span>
            {item}
          </span>
        ))}
      </div>
    </div>
  )
}

/* ── Cobertura de envio ───────────────────────────────────────────────── */

function DeliveryZonesBelt({ zones }) {
  const municipios = useMemo(() => {
    const map = {}
    for (const z of zones) {
      if (!map[z.municipio]) map[z.municipio] = []
      map[z.municipio].push(z)
    }
    return Object.entries(map).sort(([a], [b]) => a.localeCompare(b, 'es'))
  }, [zones])

  if (!municipios.length) return null

  return (
    <RevealOnView>
      <section className="border-b" style={{ borderColor: 'var(--store-border)' }}>
        <div className="mx-auto max-w-6xl px-4 py-5 sm:px-6">
          <div className="mb-3 flex items-center gap-2">
            <Truck className="tienda-third h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="tienda-ink text-sm font-semibold">Enviamos a estas zonas</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {municipios.map(([municipio, zns]) => {
              const fees = zns.map((z) => Number(z.fee))
              const minFee = Math.min(...fees)
              const maxFee = Math.max(...fees)
              const currency = zns[0].currency
              const allSameCurrency = zns.every((z) => z.currency === currency)
              const isFlat = zns.length === 1 && zns[0].zona === 'General'
              const hasRange = !isFlat && allSameCurrency && maxFee > minFee

              let priceLabel
              if (isFlat) {
                priceLabel = formatCatalogPrice(minFee, currency)
              } else if (hasRange) {
                priceLabel = `${formatCatalogPrice(minFee, currency)} – ${formatCatalogPrice(maxFee, currency)}`
              } else if (allSameCurrency) {
                priceLabel = `desde ${formatCatalogPrice(minFee, currency)}`
              } else {
                priceLabel = 'varios precios'
              }

              return (
                <div
                  key={municipio}
                  className="tienda-third-soft flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm"
                >
                  <MapPin className="tienda-third h-3.5 w-3.5 shrink-0 opacity-80" aria-hidden="true" />
                  <span className="tienda-ink font-medium">{municipio}</span>
                  <span className="tienda-muted text-xs">{priceLabel}</span>
                </div>
              )
            })}
          </div>
        </div>
      </section>
    </RevealOnView>
  )
}

/* ── Mapa de ubicacion ────────────────────────────────────────────────── */

function StoreMapSection({ lat, lng, address, hours }) {
  if (!lat || !lng) return null
  const url = mapEmbedUrl(lat, lng)

  return (
    <RevealOnView>
      <section className="border-t" style={{ borderColor: 'var(--store-border)' }}>
        <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
          <div className="mb-4 flex items-center gap-2">
            <MapPin className="tienda-third h-5 w-5 shrink-0" aria-hidden="true" />
            <h2 className="tienda-display tienda-ink text-xl font-bold">{"Donde estamos"}</h2>
          </div>
          <div className="overflow-hidden rounded-2xl border" style={{ borderColor: 'var(--store-border)' }}>
            <iframe
              title="Ubicacion de la tienda"
              src={url}
              width="100%"
              height="320"
              loading="lazy"
              className="block w-full"
              style={{ border: 0 }}
            />
          </div>
          {(address || hours) && (
            <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:gap-6">
              {address && (
                <div className="flex items-start gap-2">
                  <MapPin className="tienda-third mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="tienda-ink text-sm">{address}</span>
                </div>
              )}
              {hours && (
                <div className="flex items-start gap-2">
                  <Clock className="tienda-third mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="tienda-ink whitespace-pre-line text-sm">{hours}</span>
                </div>
              )}
            </div>
          )}
        </div>
      </section>
    </RevealOnView>
  )
}

/* ── Bubble WhatsApp flotante ─────────────────────────────────────────── */

function WhatsAppBubble({ waNumber, businessName, hidden }) {
  if (!waNumber || hidden) return null
  const body = `Hola, vengo de la tienda *${businessName}*.`
  const url = `https://wa.me/${waNumber}?text=${encodeURIComponent(body)}`

  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      aria-label="Contactar por WhatsApp"
      className="fixed bottom-5 right-5 z-20 flex h-14 w-14 items-center justify-center rounded-full text-white shadow-lg transition-transform hover:scale-110 sm:h-auto sm:w-auto sm:gap-2 sm:rounded-full sm:px-5 sm:py-3.5"
      style={{ background: '#25D366' }}
    >
      <MessageCircle className="h-6 w-6 shrink-0 sm:h-5 sm:w-5" aria-hidden="true" />
      <span className="hidden text-sm font-semibold sm:inline">WhatsApp</span>
    </a>
  )
}

/* ── Pagina ───────────────────────────────────────────────────────────── */

function StoreLoading() {
  return (
    <div className="tienda-root min-h-screen">
      <div className="h-[300px] animate-pulse bg-stone-200 sm:h-[420px]" />
      <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        <div className="mb-6 h-7 w-1/3 animate-pulse rounded bg-stone-200" />
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="h-72 animate-pulse rounded-2xl bg-stone-200" />
          ))}
        </div>
      </div>
    </div>
  )
}

export default function Tienda() {
  const { slug = '' } = useParams()
  const storeQuery = useQuery({
    queryKey: ['store', slug],
    queryFn: () => getStore(slug),
    enabled: Boolean(slug),
    staleTime: 30_000,
    // La disponibilidad cambia con los pedidos de otros clientes: se refresca
    // al volver a la pestaña y cada minuto mientras está visible.
    refetchOnWindowFocus: true,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  })

  const [search, setSearch] = useState('')
  const [category, setCategory] = useState('all')
  const [cart, setCart] = useState({})
  const [cartNotice, setCartNotice] = useState('')
  const cartRef = useRef(cart)
  cartRef.current = cart
  const [cartOpen, setCartOpen] = useState(false)
  const cartOpenRef = useRef(cartOpen)
  cartOpenRef.current = cartOpen
  const [detail, setDetail] = useState(null)
  const [customerName, setCustomerName] = useState('')
  const [customerContact, setCustomerContact] = useState('')
  const [notes, setNotes] = useState('')
  const [deliveryMethod, setDeliveryMethod] = useState('pickup')
  const [deliveryAddress, setDeliveryAddress] = useState('')
  const [deliveryMunicipio, setDeliveryMunicipio] = useState('')
  const [deliveryZonaId, setDeliveryZonaId] = useState('')
  const [orderResult, setOrderResult] = useState(null)
  // «Mis pedidos»: el navegador guarda el código de seguimiento de cada pedido (sin cuentas).
  const [hasMyOrders, setHasMyOrders] = useState(() => readMyOrders(slug).length > 0)
  // Cobro por moneda del carrito (F3b): método y comprobante de cada una.
  const [payMethods, setPayMethods] = useState({})
  const [proofs, setProofs] = useState({})
  const [couponCode, setCouponCode] = useState('')
  const proofUrlsRef = useRef({}) // evita re-subir la misma foto si el envío del pedido se reintenta

  const data = storeQuery.data
  const products = useMemo(() => data?.products || [], [data])
  const deliveryPickup = data?.delivery_pickup ?? true
  const deliveryShipping = data?.delivery_shipping ?? false
  const zones = useMemo(() => data?.delivery_zones || [], [data])
  const deliverySummary = useMemo(
    () => buildDeliverySummary({ zones, municipio: deliveryMunicipio, zonaId: deliveryZonaId }),
    [zones, deliveryMunicipio, deliveryZonaId],
  )

  // El método de entrega siempre apunta a una opción activa de la tienda.
  useEffect(() => {
    if (!data) return
    const pickup = data.delivery_pickup ?? true
    const shipping = data.delivery_shipping ?? false
    setDeliveryMethod((m) => {
      if (m === 'pickup' && pickup) return m
      if (m === 'shipping' && shipping) return m
      return pickup ? 'pickup' : (shipping ? 'shipping' : 'pickup')
    })
  }, [data])
  const accent = data?.store_color || '#006c4e'
  const onAccent = useMemo(() => readableOnAccent(accent), [accent])
  const palette = useMemo(() => generateStorePalette(accent), [accent])
  const storeLat = data?.store_lat ? Number(data.store_lat) : null
  const storeLng = data?.store_lng ? Number(data.store_lng) : null

  // Título y favicon personalizados de la tienda (se restauran al salir).
  // Se agrega un <link rel="icon"> nuevo al final del <head> para que el
  // navegador lo tome con prioridad sobre los del index.html base.
  useEffect(() => {
    if (!data) return
    const name = data.business_name || 'Tienda'
    const prevTitle = document.title
    document.title = name

    let addedLink = null
    if (data.logo_url) {
      addedLink = document.createElement('link')
      addedLink.rel = 'icon'
      addedLink.type = 'image/png'
      addedLink.href = data.logo_url
      document.head.appendChild(addedLink)
    }

    return () => {
      document.title = prevTitle
      if (addedLink && addedLink.parentNode) addedLink.parentNode.removeChild(addedLink)
    }
  }, [data])

  const categories = useMemo(
    () => [...new Set(products.map((p) => p.category).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es')),
    [products],
  )
  const hasOffers = useMemo(() => products.some((p) => p.list_price != null), [products])
  // Si la última oferta termina con el filtro puesto, se vuelve a ver todo.
  if (category === OFFERS_FILTER && data && !hasOffers) setCategory('all')
  const filtered = useMemo(() => {
    const term = search.trim().toLocaleLowerCase('es')
    const list = category === 'all' && !term ? offersFirst(products) : products
    return list.filter((p) => {
      const inCat = category === 'all' || (category === OFFERS_FILTER && hasOffers ? p.list_price != null : p.category === category)
      const inSearch = !term || `${p.name} ${p.category ?? ''}`.toLocaleLowerCase('es').includes(term)
      return inCat && inSearch
    })
  }, [category, hasOffers, products, search])

  const summary = useMemo(() => summarizeCatalogCart(products, cart), [cart, products])

  // Al refrescar la disponibilidad, el carrito se recorta a lo que hay (quita
  // agotados, baja cantidades) y se avisa sin bloquear al cliente.
  useEffect(() => {
    if (!Object.keys(cartRef.current).length) return
    const { cart: next, changes } = reconcileCart(cartRef.current, products)
    if (!changes.length) return
    const message = describeCartChanges(changes)
    setCart(next)
    setCartNotice(message)
    // Con el carrito abierto el aviso ya se ve dentro; el toast es para cuando está cerrado.
    if (!cartOpenRef.current) notify.warning(message)
  }, [products])

  const refetchStore = storeQuery.refetch
  const openCart = useCallback(() => {
    setOrderResult(null)
    setCartOpen(true)
    // Disponibilidad al día justo antes de confirmar.
    refetchStore()
  }, [refetchStore])

  const updateQty = useCallback((product, qty) => {
    // Hasta 3 decimales (a granel): sin ruido de coma flotante al sumar/restar.
    const next = Math.round(Math.min(productMaxQty(product), Number(qty)) * 1000) / 1000
    setCart((prev) => {
      if (!Number.isFinite(next) || next <= 0) {
        const copy = { ...prev }
        delete copy[product.id]
        return copy
      }
      return { ...prev, [product.id]: next }
    })
  }, [])

  const addToCart = useCallback((product) => {
    updateQty(product, Math.min(1, productMaxQty(product)))
  }, [updateQty])

  const currencies = useMemo(() => cartCurrencies(summary.totals), [summary.totals])

  // Cupón: el total con descuento lo calcula el servidor. Al cambiar el carrito se vuelve a pedir
  // (clave nueva) y, hasta que responde, no se puede enviar con un total viejo.
  const offersEnabled = Boolean(data?.offers_enabled)
  const quoteItems = useMemo(() => summary.lines.map((l) => ({ productId: l.id, quantity: l.quantity })), [summary.lines])
  const quoteQuery = useQuery({
    queryKey: ['store-quote', slug, couponCode, cartItemsKey(summary.lines)],
    queryFn: () => quoteStoreOrder({ slug, items: quoteItems, couponCode }),
    enabled: Boolean(offersEnabled && couponCode && quoteItems.length),
    staleTime: 0,
    gcTime: 0,
    retry: 1,
  })
  const quote = couponCode && !quoteQuery.isFetching && !quoteQuery.isError ? quoteQuery.data ?? null : null
  const checkingCoupon = Boolean(couponCode) && quoteQuery.isFetching
  const shownTotals = useMemo(() => quoteTotals(summary.totals, quote), [summary.totals, quote])

  const setCurrencyMethod = useCallback((currency, method) => {
    setPayMethods((prev) => ({ ...prev, [currency]: method }))
  }, [])
  const setCurrencyProof = useCallback((currency, p) => {
    setProofs((prev) => ({ ...prev, [currency]: p }))
    delete proofUrlsRef.current[currency]
  }, [])
  const missingProofs = useMemo(
    () => missingProofCurrencies(currencies, payMethods, proofs),
    [currencies, payMethods, proofs],
  )

  const orderMutation = useMutation({
    mutationFn: async () => {
      const pay = data?.payment
      const urls = {}
      for (const currency of transferCurrencies(currencies, payMethods)) {
        const photo = proofs[currency]
        if (!pay?.business_id || !photo) {
          throw Object.assign(new Error(currencies.length > 1
            ? `Adjunta la foto del comprobante de la transferencia en ${currency}.`
            : 'Adjunta la foto del comprobante de la transferencia.'), { code: '22023' })
        }
        if (!proofUrlsRef.current[currency]) {
          proofUrlsRef.current[currency] = await uploadPaymentProof({
            businessId: pay.business_id, blob: photo.blob, ext: photo.ext, type: photo.type,
          })
        }
        urls[currency] = proofUrlsRef.current[currency]
      }
      const { payments, paymentMethod, paymentProofUrl } = buildOrderPayment(currencies, payMethods, urls)
      return submitStoreOrder({
      paymentMethod, paymentProofUrl, payments,
      slug,
      customerName,
      customerContact: toStoredPhone(customerContact),
      notes,
      deliveryMethod,
      deliveryAddress: deliveryMethod === 'shipping' ? deliveryAddress : null,
      deliveryZoneId: deliveryMethod === 'shipping' ? (deliveryZonaId || null) : null,
      items: quoteItems,
      ...(offersEnabled && {
        couponCode: quote?.coupon?.code ?? null,
        expectedTotals: expectedTotals(summary.lines, quote),
      }),
      })
    },
    onSuccess: (result) => {
      if (result?.tracking_token) {
        rememberOrder(slug, { token: result.tracking_token, orderNumber: result.order_number })
        setHasMyOrders(true)
      }
      setOrderResult({
        ...result,
        snapshot: {
          lines: summary.lines,
          totals: shownTotals,
          coupon: quote?.coupon ?? null,
          payment: {
            entries: currencies.map((currency) => ({
              currency,
              method: methodFor(payMethods, currency),
              proofUrl: proofUrlsRef.current[currency] ?? null,
            })),
          },
          name: customerName,
          contact: toStoredPhone(customerContact),
          notes,
          delivery: {
            method: deliveryMethod,
            address: deliveryMethod === 'shipping' ? deliveryAddress : '',
            // La tarifa mostrada es la que CONGELÓ la RPC, no la calculada en cliente.
            zoneLabel: result?.delivery_zone_label ?? null,
            shippingFee: result?.shipping_fee ?? null,
            shippingCurrency: result?.shipping_currency ?? null,
          },
        },
      })
      setCouponCode('')
      setPayMethods({})
      setProofs({})
      proofUrlsRef.current = {}
      setCart({})
      setCartNotice('')
      setCustomerName('')
      setCustomerContact('')
      setNotes('')
      setDeliveryAddress('')
      setDeliveryMunicipio('')
      setDeliveryZonaId('')
      // Las unidades del pedido quedan reservadas: refrescar la disponibilidad.
      refetchStore()
    },
    // Si faltó stock (o el producto cambió), se ajusta el carrito a lo disponible.
    onError: () => {
      refetchStore()
      if (couponCode) quoteQuery.refetch()
    },
  })

  const waNumber = useMemo(() => data?.store_whatsapp?.replace(/\D/g, '') || '', [data])

  // Para el pie y el botón flotante: contacto directo, sin depender del carrito.
  const footerWhatsappUrl = useMemo(() => {
    if (!waNumber) return null
    const body = `Hola, vengo de la tienda *${data.business_name}*.`
    return `https://wa.me/${waNumber}?text=${encodeURIComponent(body)}`
  }, [waNumber, data])

  // Enlace de seguimiento del pedido recién enviado (solo si la RPC ya devuelve el código).
  const trackingUrl = useMemo(
    () => (orderResult?.tracking_token ? orderTrackingUrl(window.location.origin, slug, orderResult.tracking_token) : null),
    [orderResult, slug],
  )
  const trackingPath = orderResult?.tracking_token ? orderTrackingPath(slug, orderResult.tracking_token) : null

  // Tras enviar: mensaje con el número de pedido y el detalle (desde el snapshot).
  const successWhatsappUrl = useMemo(() => {
    const snap = orderResult?.snapshot
    if (!waNumber || !snap) return null
    const lines = (snap.lines || []).map((l) =>
      `• ${l.name} × ${formatStoreQty(l.quantity, l)} — ${formatCatalogPrice(l.unit_price * l.quantity, l.currency)}`)
    const totals = (snap.totals || []).map(({ currency, amount }) => formatCatalogPrice(amount, currency)).join(' + ')
    const body = [
      `Hola, hice el pedido *#${orderResult.order_number}* en *${data.business_name}*:`,
      '',
      ...lines,
      '',
      snap.coupon
        ? `Cupón ${snap.coupon.code}: ${Object.entries(snap.coupon.discounts).map(([c, a]) => `−${formatCatalogPrice(a, c)}`).join(' y ')}`
        : '',
      totals ? `Total: ${totals}` : '',
      snap.delivery?.method === 'shipping'
        ? `Entrega: Mensajería${snap.delivery.address ? ` — ${snap.delivery.address}` : ''}`
        : 'Entrega: Recogida en tienda',
      ...paymentWhatsappLines(snap.payment),
      snap.delivery?.method === 'shipping' && snap.delivery.zoneLabel
        ? `Zona: ${snap.delivery.zoneLabel}`
        : '',
      snap.delivery?.method === 'shipping' && snap.delivery.shippingFee != null
        ? `Mensajería: ${formatCatalogPrice(snap.delivery.shippingFee, snap.delivery.shippingCurrency)}`
        : (snap.delivery?.method === 'shipping' ? 'Mensajería: a consultar' : ''),
      snap.name ? `Nombre: ${snap.name}` : '',
      snap.contact ? `Contacto: ${snap.contact}` : '',
      snap.notes ? `Nota: ${snap.notes}` : '',
      trackingUrl ? `Seguimiento: ${trackingUrl}` : '',
    ].filter(Boolean).join('\n')
    return `https://wa.me/${waNumber}?text=${encodeURIComponent(body)}`
  }, [waNumber, data, orderResult, trackingUrl])

  const rootStyle = palette

  if (storeQuery.isLoading) return <StoreLoading />

  if (storeQuery.isError || !data) {
    return (
      <div className="tienda-root flex min-h-screen flex-col items-center justify-center px-4 text-center" style={rootStyle}>
        <div className="tienda-accent-soft mb-5 flex h-16 w-16 items-center justify-center rounded-2xl">
          <Store className="h-8 w-8" style={{ color: 'var(--store-accent)' }} aria-hidden="true" />
        </div>
        <h1 className="tienda-display tienda-ink text-2xl font-bold">
          {storeQuery.isError ? 'No se pudo cargar la tienda' : 'Esta tienda no está disponible'}
        </h1>
        <p className="tienda-muted mt-2 max-w-sm">
          {storeQuery.isError
            ? 'Comprueba tu conexión e inténtalo de nuevo.'
            : 'Ahora mismo no recibe pedidos por internet. Si llegaste por un enlace, comprueba que esté bien escrito.'}
        </p>
        {storeQuery.isError && (
          <button className="tienda-btn mt-6 px-5 py-2.5" onClick={() => storeQuery.refetch()}>Reintentar</button>
        )}
        {/* La tienda puede cerrar con pedidos en curso: el comprador los sigue viendo. */}
        {!storeQuery.isError && hasMyOrders && (
          <>
            <p className="tienda-muted mt-4 max-w-sm text-sm">Puedes seguir viendo los pedidos que ya hiciste aquí.</p>
            <a href={myOrdersPath(slug)} className="tienda-btn mt-3 px-5 py-2.5">Ver mis pedidos</a>
          </>
        )}
      </div>
    )
  }

  const hasBanner = Boolean(data.store_banner_url)
  const submitError = orderMutation.error ? storeOrderErrorMessage(orderMutation.error, getSupabaseErrorMessage) : ''
  const hasContact = data.store_address || data.store_phone || data.store_email || data.store_hours
    || data.store_instagram || data.store_facebook || data.store_whatsapp

  return (
    <div className="tienda-root min-h-screen" style={rootStyle}>
      {/* Barra superior */}
      <div className="tienda-accent-bg flex items-center justify-center gap-2 px-4 py-1.5 text-center text-[13px] font-medium">
        <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
        Pedidos por WhatsApp · coordinas pago y entrega
      </div>

      {/* Header sticky */}
      <header className="tienda-surface sticky top-0 z-40 border-b" style={{ borderColor: 'var(--store-border)' }}>
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center">
            <a href={`/tienda/${data.slug}`} className="tienda-display tienda-ink min-w-0 truncate text-lg font-extrabold sm:text-xl">
              {data.business_name}
            </a>
          </div>
          <div className="flex shrink-0 items-center gap-2">
          {hasMyOrders && (
            <a href={myOrdersPath(slug)} className="tienda-btn-outline flex h-10 items-center gap-2 px-3.5 text-sm font-semibold">
              <PackageSearch className="h-4 w-4" aria-hidden="true" />
              <span className="hidden sm:inline">Mis pedidos</span>
              <span className="sr-only sm:hidden">Mis pedidos</span>
            </a>
          )}
          <button
            type="button"
            className="tienda-btn-outline relative flex h-10 items-center gap-2 px-3.5 text-sm font-semibold"
            onClick={openCart}
            aria-label="Abrir carrito"
          >
            <ShoppingBag className="h-4 w-4" aria-hidden="true" />
            <span className="hidden sm:inline">Carrito</span>
            {summary.productCount > 0 && (
              <span
                key={summary.productCount}
                className="tienda-pop tienda-accent-bg absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[11px] font-bold"
              >
                {summary.productCount}
              </span>
            )}
          </button>
          </div>
        </div>
      </header>

      {/* Hero */}
      <section
        className="relative flex min-h-[320px] items-end overflow-hidden sm:min-h-[440px]"
        style={hasBanner ? undefined : { background: `linear-gradient(135deg, ${accent} 0%, color-mix(in srgb, ${accent} 70%, #000000) 100%)` }}
      >
        {hasBanner && (
          <>
            <img src={data.store_banner_url} alt="" className="absolute inset-0 h-full w-full object-cover" />
            <div
              className="absolute inset-0"
              style={{ background: `linear-gradient(to top, color-mix(in srgb, ${accent} 92%, #000000) 0%, color-mix(in srgb, ${accent} 30%, transparent) 55%, transparent 100%)` }}
            />
          </>
        )}
        <div className="relative mx-auto w-full max-w-6xl px-4 pb-8 pt-16 sm:px-6 sm:pb-12">
          <h1
            className="tienda-display tienda-reveal max-w-2xl text-3xl font-extrabold sm:text-5xl"
            style={{ color: hasBanner ? '#ffffff' : onAccent }}
          >
            {data.business_name}
          </h1>
          {data.store_tagline && (
            <p
              className="tienda-reveal mt-3 max-w-xl text-base sm:text-lg"
              style={{ color: hasBanner ? 'rgba(255,255,255,0.88)' : onAccent, opacity: hasBanner ? 1 : 0.85, animationDelay: '80ms' }}
            >
              {data.store_tagline}
            </p>
          )}
          <a
            href="#productos"
            className="tienda-reveal mt-6 inline-flex items-center gap-2 rounded-xl bg-white px-5 py-2.5 text-sm font-semibold text-stone-900 shadow-lg transition-transform hover:translate-y-[-2px]"
            style={{ animationDelay: '160ms' }}
          >
            Ver productos
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </a>
        </div>
      </section>

      {/* Cinta publicitaria */}
      <TickerBelt text={data.store_ticker} />

      {/* Franja de confianza */}
      <section className="border-b" style={{ borderColor: 'var(--store-border)' }}>
        <div className="mx-auto grid max-w-6xl grid-cols-1 gap-3 px-4 py-5 sm:grid-cols-3 sm:px-6">
          {[
            { icon: MessageCircle, title: 'Pedido por WhatsApp', text: 'Envías tu pedido y te responden directo.' },
            { icon: BadgeCheck, title: 'Sin compromiso', text: 'Pedir no es comprar; confirman antes.' },
            { icon: Clock, title: 'Atención cercana', text: 'Coordinan contigo pago y entrega.' },
          ].map(({ icon: Icon, title, text }) => (
            <div key={title} className="flex items-start gap-3">
              <div className="tienda-third-soft flex h-10 w-10 shrink-0 items-center justify-center rounded-xl">
                <Icon className="h-5 w-5 tienda-third" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <p className="tienda-ink text-sm font-semibold">{title}</p>
                <p className="tienda-muted text-[13px]">{text}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Cobertura de envio */}
      {deliveryShipping && zones.length > 0 && (
        <DeliveryZonesBelt zones={zones} />
      )}

      {/* Buscador + categorías */}
      <div id="productos" className="mx-auto max-w-6xl px-4 pt-7 sm:px-6">
        <div className="relative max-w-xl">
          <Search className="tienda-muted pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2" aria-hidden="true" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar productos…"
            aria-label="Buscar productos"
            className="tienda-ink h-11 w-full rounded-xl border bg-white pl-10 pr-4 text-[15px] outline-none transition-colors placeholder:text-stone-400"
            style={{ borderColor: 'var(--store-border)' }}
          />
        </div>
        {(categories.length > 0 || hasOffers) && (
          <div className="mt-4 flex gap-2 overflow-x-auto pb-1" aria-label="Categorías">
            {['all', ...(hasOffers ? [OFFERS_FILTER] : []), ...categories].map((cat) => {
              const active = category === cat
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategory(cat)}
                  className={cn(
                    'shrink-0 rounded-full border px-4 py-1.5 text-sm font-medium transition-colors',
                    active ? 'tienda-accent-bg' : 'tienda-surface tienda-ink',
                  )}
                  style={{ borderColor: active ? 'transparent' : 'var(--store-border)' }}
                >
                  {cat === 'all' ? 'Todos' : cat === OFFERS_FILTER ? 'Ofertas' : cat}
                </button>
              )
            })}
          </div>
        )}
      </div>

      {/* Grilla */}
      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
        <div className="mb-4 flex items-baseline justify-between gap-2">
          <h2 className="tienda-display tienda-ink text-xl font-bold">Productos</h2>
          <span className="tienda-muted text-sm">
            {filtered.length} {filtered.length === 1 ? 'producto' : 'productos'}
          </span>
        </div>

        {filtered.length ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4">
            {filtered.map((product, i) => (
              <RevealOnView key={product.id} delay={(i % 4) * 60} className="h-full">
                <ProductCard
                  product={product}
                  quantity={Number(cart[product.id]) || 0}
                  onAdd={addToCart}
                  onChange={updateQty}
                  onOpen={setDetail}
                />
              </RevealOnView>
            ))}
          </div>
        ) : (
          <div className="tienda-card flex flex-col items-center gap-2 py-14 text-center">
            <ShoppingBag className="tienda-muted h-8 w-8 opacity-50" aria-hidden="true" />
            <p className="tienda-ink font-semibold">
              {products.length ? 'No hay productos con esa búsqueda.' : 'Esta tienda aún no tiene productos.'}
            </p>
            {search && (
              <button className="tienda-accent text-sm font-semibold" onClick={() => setSearch('')}>
                Limpiar búsqueda
              </button>
            )}
          </div>
        )}
      </main>

      {/* Mapa de ubicacion */}
      <StoreMapSection
        lat={storeLat}
        lng={storeLng}
        address={data.store_address}
        hours={data.store_hours}
      />

      {/* Footer con contacto */}
      <footer className="mt-8 border-t" style={{ borderColor: 'var(--store-border)' }}>
        <div className="mx-auto grid max-w-6xl gap-8 px-4 py-10 sm:grid-cols-2 sm:px-6">
          <div>
            <p className="tienda-display tienda-ink text-xl font-extrabold">{data.business_name}</p>
            {data.store_tagline && <p className="tienda-muted mt-2 max-w-sm text-sm">{data.store_tagline}</p>}
            {footerWhatsappUrl && (
              <a
                href={footerWhatsappUrl}
                target="_blank"
                rel="noreferrer"
                className="mt-4 inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold text-white transition-opacity hover:opacity-90"
                style={{ background: '#25D366' }}
              >
                <MessageCircle className="h-4 w-4" aria-hidden="true" />
                Escríbenos por WhatsApp
              </a>
            )}
          </div>

          {hasContact && (
            <div>
              <h3 className="tienda-ink mb-3 text-sm font-bold uppercase tracking-wide">Contacto</h3>
              <ul className="space-y-2.5 text-sm">
                {data.store_address && (
                  <li className="flex items-start gap-2.5">
                    <MapPin className="mt-0.5 h-4 w-4 shrink-0" style={{ color: 'var(--store-accent)' }} aria-hidden="true" />
                    <span className="tienda-ink">{data.store_address}</span>
                  </li>
                )}
                {data.store_phone && (
                  <li className="flex items-center gap-2.5">
                    <Phone className="h-4 w-4 shrink-0" style={{ color: 'var(--store-accent)' }} aria-hidden="true" />
                    <a className="tienda-ink hover:underline" href={`tel:${data.store_phone.replace(/\s/g, '')}`}>{data.store_phone}</a>
                  </li>
                )}
                {data.store_email && (
                  <li className="flex items-center gap-2.5">
                    <Mail className="h-4 w-4 shrink-0" style={{ color: 'var(--store-accent)' }} aria-hidden="true" />
                    <a className="tienda-ink hover:underline" href={`mailto:${data.store_email}`}>{data.store_email}</a>
                  </li>
                )}
                {data.store_hours && (
                  <li className="flex items-start gap-2.5">
                    <Clock className="mt-0.5 h-4 w-4 shrink-0" style={{ color: 'var(--store-accent)' }} aria-hidden="true" />
                    <span className="tienda-ink whitespace-pre-line">{data.store_hours}</span>
                  </li>
                )}
              </ul>
              {(data.store_instagram || data.store_facebook) && (
                <div className="mt-4 flex gap-2">
                  {data.store_instagram && (
                    <a
                      href={data.store_instagram.startsWith('http') ? data.store_instagram : `https://instagram.com/${data.store_instagram.replace('@', '')}`}
                      target="_blank" rel="noreferrer"
                      className="tienda-btn-outline flex h-10 w-10 items-center justify-center" aria-label="Instagram"
                    >
                      <Instagram className="h-4 w-4" aria-hidden="true" />
                    </a>
                  )}
                  {data.store_facebook && (
                    <a
                      href={data.store_facebook.startsWith('http') ? data.store_facebook : `https://facebook.com/${data.store_facebook}`}
                      target="_blank" rel="noreferrer"
                      className="tienda-btn-outline flex h-10 w-10 items-center justify-center" aria-label="Facebook"
                    >
                      <Facebook className="h-4 w-4" aria-hidden="true" />
                    </a>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
        <div className="border-t pb-24 pt-4 text-center sm:pb-28" style={{ borderColor: 'var(--store-border)' }}>
          <p className="tienda-muted text-xs">Hecho con GESTIA</p>
        </div>
      </footer>

      {/* Bubble WhatsApp */}
      <WhatsAppBubble
        waNumber={waNumber}
        businessName={data.business_name}
        hidden={summary.productCount > 0 && !cartOpen && !detail}
      />

      {/* Barra flotante del carrito (móvil y desktop) */}
      {summary.productCount > 0 && !cartOpen && !detail && (
        <div className="fixed inset-x-0 bottom-0 z-30 px-3 pb-3 sm:px-6 sm:pb-5">
          <button
            onClick={openCart}
            className="tienda-btn tienda-shadow mx-auto flex w-full max-w-md items-center justify-between gap-3 px-5 py-3.5"
          >
            <span className="flex items-center gap-2 text-sm font-semibold">
              <ShoppingBag className="h-4 w-4" aria-hidden="true" />
              {summary.productCount} {summary.productCount === 1 ? 'producto' : 'productos'}
            </span>
            <span className="text-sm font-bold tabular-nums">
              {summary.totals.map(({ currency, amount }) => formatCatalogPrice(amount, currency)).join(' · ')}
            </span>
          </button>
        </div>
      )}

      {/* Drawer: detalle de producto */}
      <SideDrawer open={Boolean(detail)} onClose={() => setDetail(null)} label={detail?.name || 'Producto'}>
        {detail && (
          <DetailBody
            product={detail}
            quantity={Number(cart[detail.id]) || 0}
            onClose={() => setDetail(null)}
            onAdd={addToCart}
            onChange={updateQty}
          />
        )}
      </SideDrawer>

      {/* Drawer: carrito + checkout */}
      <SideDrawer open={cartOpen} onClose={() => setCartOpen(false)} label="Carrito">
        <CartBody
          summary={summary}
          onClose={() => setCartOpen(false)}
          onChange={updateQty}
          orderResult={orderResult}
          whatsappUrl={successWhatsappUrl}
          trackingUrl={trackingUrl}
          trackingPath={trackingPath}
          customerName={customerName}
          setCustomerName={setCustomerName}
          customerContact={customerContact}
          setCustomerContact={setCustomerContact}
          notes={notes}
          setNotes={setNotes}
          deliveryPickup={deliveryPickup}
          deliveryShipping={deliveryShipping}
          deliveryMethod={deliveryMethod}
          setDeliveryMethod={setDeliveryMethod}
          deliveryAddress={deliveryAddress}
          setDeliveryAddress={setDeliveryAddress}
          zones={zones}
          deliverySummary={deliverySummary}
          deliveryMunicipio={deliveryMunicipio}
          setDeliveryMunicipio={setDeliveryMunicipio}
          deliveryZonaId={deliveryZonaId}
          setDeliveryZonaId={setDeliveryZonaId}
          payment={data.payment}
          totals={shownTotals}
          coupon={quote?.coupon ?? null}
          couponField={offersEnabled && (data.accepts_coupons || couponCode) ? (
            <CouponField
              code={couponCode} quote={quote} checking={checkingCoupon} failed={quoteQuery.isError}
              onApply={setCouponCode} onRemove={() => setCouponCode('')} onRetry={() => quoteQuery.refetch()}
            />
          ) : null}
          couponPending={checkingCoupon || Boolean(couponCode && quoteQuery.isError)}
          currencies={currencies}
          payMethods={payMethods}
          setCurrencyMethod={setCurrencyMethod}
          onProofChange={setCurrencyProof}
          missingProofs={missingProofs}
          cartNotice={cartNotice}
          onDismissNotice={() => setCartNotice('')}
          submitError={submitError}
          submitting={orderMutation.isPending}
          onSubmit={() => orderMutation.mutate()}
        />
      </SideDrawer>
    </div>
  )
}

/* ── Cuerpo del drawer de detalle ─────────────────────────────────────── */

function DetailBody({ product, quantity, onClose, onAdd, onChange }) {
  const soldOut = Boolean(product.sold_out)
  const maxQty = productMaxQty(product)
  const lowQty = lowStockQty(product)
  const lowUnit = Number(lowQty) === 1 ? stockUnitShort(product.stock_unit) : stockUnitPlural(product.stock_unit)

  return (
    <>
      <div className="flex items-center justify-between border-b px-4 py-3" style={{ borderColor: 'var(--store-border)' }}>
        <span className="tienda-ink text-sm font-semibold">Detalle</span>
        <button className="tienda-muted rounded-full p-1.5 hover:bg-stone-100" onClick={onClose} aria-label="Cerrar">
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto">
        <ProductImage src={product.image_url} alt={product.name} rounded="rounded-none" />
        <div className="space-y-3 p-5">
          {product.category && (
            <p className="tienda-muted text-xs font-medium uppercase tracking-wide">{product.category}</p>
          )}
          <h2 className="tienda-display tienda-ink text-2xl font-bold">{product.name}</h2>
          <div className="flex items-center justify-between gap-3">
            <StorePrice product={product} large />
            {soldOut ? (
              <p className="text-sm font-semibold text-amber-600">Agotado</p>
            ) : lowQty != null ? (
              <p className="text-sm font-semibold text-amber-600">
                {isMeasureProduct(product) ? lowStockLabel(product) : lowQty === 1 ? 'Última unidad' : `Quedan ${lowQty} ${lowUnit}`}
              </p>
            ) : null}
          </div>
          {product.description && (
            <p className="tienda-muted text-[15px] leading-relaxed">{product.description}</p>
          )}
        </div>
      </div>

      <div className="border-t p-4" style={{ borderColor: 'var(--store-border)' }}>
        {quantity > 0 ? (
          <div>
            <div className="flex items-center gap-3">
              <QtyControl product={product} quantity={quantity} className="w-44 shrink-0" onChange={(q) => onChange(product, q)} />
              <button className="tienda-btn h-11 flex-1 text-sm" onClick={onClose}>Seguir viendo</button>
            </div>
            {isAtMax(product, quantity) && (
              <p className="mt-2 text-xs font-medium text-amber-600" role="status">
                Máximo disponible: no hay más unidades para añadir.
              </p>
            )}
          </div>
        ) : (
          <button
            className="tienda-btn flex h-11 w-full items-center justify-center gap-2 text-sm disabled:opacity-50"
            disabled={soldOut}
            onClick={() => { onAdd(product); onClose() }}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            {soldOut ? 'Agotado' : 'Añadir al carrito'}
          </button>
        )}
      </div>
    </>
  )
}

/* ── Cuerpo del drawer de carrito ─────────────────────────────────────── */

function DeliveryOption({ active, icon: Icon, label, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'flex items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-sm font-semibold transition',
        active ? 'tienda-accent-bg' : 'tienda-ink bg-white',
      )}
      style={active ? undefined : { borderColor: 'var(--store-border)' }}
    >
      <Icon className="h-4 w-4" aria-hidden="true" />
      {label}
    </button>
  )
}

export function PaymentSection({ payment, currencies = [], methods, setMethod, onProofChange }) {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(payment.card_number)
      notify.success('Número de tarjeta copiado')
    } catch {
      notify.error('No se pudo copiar', { description: 'Selecciona y copia el número mostrado.' })
    }
  }
  const multi = currencies.length > 1
  const list = currencies.length ? currencies : ['']
  const firstTransfer = list.find((c) => methodFor(methods, c) === 'transfer')
  const cardInfo = (
    <div className="tienda-accent-soft space-y-1 rounded-xl px-3.5 py-3 text-sm">
      <p className="tienda-muted text-xs font-medium uppercase tracking-wide">Transfiere a esta tarjeta</p>
      <div className="flex items-center justify-between gap-2">
        <p className="tienda-ink min-w-0 break-all text-base font-bold tabular-nums">{formatCardNumber(payment.card_number)}</p>
        <button
          type="button" onClick={copy} aria-label="Copiar número de tarjeta"
          className="tienda-btn-outline flex h-9 shrink-0 items-center gap-1.5 px-3 text-xs font-semibold"
        >
          <Copy className="h-3.5 w-3.5" aria-hidden="true" /> Copiar
        </button>
      </div>
      {payment.holder && <p className="tienda-ink">Titular: <strong>{payment.holder}</strong></p>}
      {payment.bank && <p className="tienda-ink">Banco: <strong>{payment.bank}</strong></p>}
    </div>
  )
  return (
    <div className="space-y-3 border-t pt-4" style={{ borderColor: 'var(--store-border)' }}>
      <p className="tienda-ink text-sm font-medium">{multi ? '¿Cómo vas a pagar cada moneda?' : '¿Cómo vas a pagar?'}</p>
      {list.map((currency) => {
        const method = methodFor(methods, currency)
        return (
          <div key={currency || 'single'} className={multi ? 'space-y-2 rounded-xl border p-3' : 'space-y-2'} style={multi ? { borderColor: 'var(--store-border)' } : undefined}>
            {multi && <p className="tienda-ink text-sm font-semibold">Pagas en {currency}</p>}
            <div className="grid grid-cols-2 gap-2">
              <DeliveryOption active={method === 'cash'} icon={Wallet} label="Efectivo" onClick={() => setMethod(currency, 'cash')} />
              <DeliveryOption active={method === 'transfer'} icon={CreditCard} label="Transferencia" onClick={() => setMethod(currency, 'transfer')} />
            </div>
            {method === 'transfer' && currency === firstTransfer && cardInfo}
            {method === 'transfer' && (
              <div className="space-y-1.5">
                <p className="tienda-ink text-sm font-medium">
                  Foto del comprobante{multi ? ` en ${currency}` : ''} <span className="text-red-600">*</span>
                </p>
                <ProofCapture
                  onChange={(p) => onProofChange(currency, p)}
                  label="Tomar foto del comprobante"
                  hint="Haz la transferencia y toma una captura o foto de la confirmación. Es obligatorio para enviar el pedido."
                />
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

function CartBody({
  summary, onClose, onChange, orderResult, whatsappUrl, trackingUrl = null, trackingPath = null,
  customerName, setCustomerName, customerContact, setCustomerContact,
  notes, setNotes, deliveryPickup, deliveryShipping,
  deliveryMethod, setDeliveryMethod, deliveryAddress, setDeliveryAddress,
  zones = [], deliverySummary, deliveryMunicipio, setDeliveryMunicipio,
  deliveryZonaId, setDeliveryZonaId,
  payment, currencies = [], payMethods, setCurrencyMethod, onProofChange, missingProofs = [],
  cartNotice, onDismissNotice, submitError, submitting, onSubmit,
  totals, coupon = null, couponField = null, couponPending = false,
}) {
  const inputCls = 'tienda-ink h-11 w-full rounded-xl border bg-white px-3.5 text-[15px] outline-none placeholder:text-stone-400'
  const inputStyle = { borderColor: 'var(--store-border)' }
  const bothDelivery = deliveryPickup && deliveryShipping
  const hasZones = zones.length > 0
  const selectedZone = deliveryMethod === 'shipping' ? deliverySummary?.selected ?? null : null

  // Municipio con un único precio fijo (zona='General'): auto-seleccionar y ocultar el selector.
  const isGeneralFlat = Boolean(
    deliveryMunicipio
    && deliverySummary.zonasForMunicipio.length === 1
    && deliverySummary.zonasForMunicipio[0]?.zona === 'General',
  )
  useEffect(() => {
    if (isGeneralFlat) setDeliveryZonaId(String(deliverySummary.zonasForMunicipio[0].id))
  }, [isGeneralFlat, deliverySummary.zonasForMunicipio, setDeliveryZonaId])

  // Totales: la mensajería es su propia línea; el total agrupa por moneda.
  const totalByCurrency = useMemo(() => {
    const productTotals = Object.fromEntries((totals || []).map((t) => [t.currency, t.amount]))
    const { lines } = cartTotals({ productTotals, shipping: selectedZone })
    const by = {}
    for (const l of lines) by[l.currency] = (by[l.currency] || 0) + l.amount
    return by
  }, [totals, selectedZone])

  return (
    <>
      <div className="flex items-center justify-between border-b px-4 py-3" style={{ borderColor: 'var(--store-border)' }}>
        <span className="tienda-display tienda-ink text-base font-bold">
          {orderResult ? 'Pedido enviado' : 'Tu carrito'}
        </span>
        <button className="tienda-muted rounded-full p-1.5 hover:bg-stone-100" onClick={onClose} aria-label="Cerrar">
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>

      {orderResult ? (
        <div className="flex flex-1 flex-col gap-4 overflow-y-auto p-5">
          <div className="flex flex-col items-center gap-3 py-4 text-center">
            <div className="tienda-accent-soft flex h-16 w-16 items-center justify-center rounded-full">
              <CheckCircle2 className="h-8 w-8" style={{ color: 'var(--store-accent)' }} aria-hidden="true" />
            </div>
            <div>
              <p className="tienda-ink text-lg font-bold">Tu pedido llegó al negocio</p>
              <p className="tienda-muted mt-0.5 text-sm">Te contactarán para confirmar precio y entrega.</p>
            </div>
            {orderResult.order_number != null && (
              <div className="tienda-accent-soft mt-1 rounded-xl px-5 py-3">
                <p className="tienda-muted text-xs font-medium uppercase tracking-wide">Tu número de pedido</p>
                <p className="tienda-display text-3xl font-extrabold" style={{ color: 'var(--store-accent)' }}>
                  #{orderResult.order_number}
                </p>
                <p className="tienda-muted mt-0.5 text-xs">Menciónalo si hablas con el negocio sobre tu pedido.</p>
              </div>
            )}
            {orderResult.snapshot?.delivery && (
              <div className="flex flex-col items-center gap-0.5">
                <p className="tienda-muted inline-flex items-center gap-1.5 text-sm">
                  {orderResult.snapshot.delivery.method === 'shipping'
                    ? <><Truck className="h-4 w-4" aria-hidden="true" /> Entrega por mensajería</>
                    : <><Store className="h-4 w-4" aria-hidden="true" /> Recogida en tienda</>}
                </p>
                {orderResult.snapshot.delivery.method === 'shipping' && (
                  orderResult.snapshot.delivery.shippingFee != null ? (
                    <p className="tienda-ink text-sm font-semibold">
                      {orderResult.snapshot.delivery.zoneLabel ? `${orderResult.snapshot.delivery.zoneLabel} · ` : ''}
                      {formatCatalogPrice(orderResult.snapshot.delivery.shippingFee, orderResult.snapshot.delivery.shippingCurrency)}
                    </p>
                  ) : (
                    <p className="tienda-muted text-xs">Costo de mensajería a confirmar por WhatsApp.</p>
                  )
                )}
              </div>
            )}
          </div>
          {whatsappUrl && (
            <a
              href={whatsappUrl}
              target="_blank"
              rel="noreferrer"
              className="flex items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold text-white"
              style={{ background: '#25D366' }}
            >
              <MessageCircle className="h-4 w-4" aria-hidden="true" />
              Confirmar por WhatsApp
            </a>
          )}
          {trackingPath && (
            <div className="grid grid-cols-2 gap-2">
              <a href={trackingPath} className="tienda-btn-outline flex h-11 items-center justify-center gap-2 text-sm font-semibold">
                <PackageSearch className="h-4 w-4" aria-hidden="true" /> Ver mi pedido
              </a>
              <button
                type="button"
                className="tienda-btn-outline flex h-11 items-center justify-center gap-2 text-sm font-semibold"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(trackingUrl)
                    notify.success('Enlace copiado')
                  } catch {
                    notify.error('No se pudo copiar', { description: 'Abre «Ver mi pedido» y guarda esa página.' })
                  }
                }}
              >
                <Copy className="h-4 w-4" aria-hidden="true" /> Copiar enlace
              </button>
            </div>
          )}
          <button className="tienda-btn-outline h-11 text-sm font-semibold" onClick={onClose}>Seguir comprando</button>
        </div>
      ) : summary.productCount === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
          <ShoppingBag className="tienda-muted h-10 w-10 opacity-40" aria-hidden="true" />
          <p className="tienda-ink font-semibold">Tu carrito está vacío</p>
          {cartNotice && <p className="text-xs font-medium text-amber-700" role="status">{cartNotice}</p>}
          <button className="tienda-btn px-5 py-2.5 text-sm" onClick={onClose}>Ver productos</button>
        </div>
      ) : (
        <form
          className="flex flex-1 flex-col overflow-hidden"
          onSubmit={(e) => { e.preventDefault(); onSubmit() }}
        >
          <div className="flex-1 space-y-4 overflow-y-auto p-4">
            {cartNotice && (
              <div
                role="status"
                className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800"
              >
                <p className="min-w-0 flex-1">{cartNotice}</p>
                <button
                  type="button"
                  className="shrink-0 rounded-full p-0.5 text-amber-700 hover:bg-amber-100"
                  onClick={onDismissNotice}
                  aria-label="Cerrar aviso"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            )}

            {/* Líneas */}
            <ul className="space-y-3">
              {summary.lines.map((line) => (
                <li key={line.id} className="flex items-center gap-3">
                  <ProductImage src={line.image_url} alt={line.name} rounded="rounded-xl h-16 w-16 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <p className="tienda-ink line-clamp-1 text-sm font-semibold">{line.name}</p>
                    <p className="tienda-muted flex flex-wrap gap-x-1.5 text-xs">
                      <span>{formatCatalogPrice(line.unit_price, line.currency)} / {stockUnitShort(line.stock_unit)}</span>
                      {line.list_price != null && <s>{formatCatalogPrice(line.list_price, line.currency)}</s>}
                    </p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1">
                      <QtyControl product={line} quantity={line.quantity} size="sm" className="w-40 max-w-full" onChange={(q) => onChange(line, q)} />
                      <StockHint product={line} quantity={line.quantity} />
                    </div>
                  </div>
                  <span className="tienda-ink shrink-0 text-sm font-bold tabular-nums">
                    {formatCatalogPrice(line.unit_price * line.quantity, line.currency)}
                  </span>
                </li>
              ))}
            </ul>

            <div className="space-y-1 border-t pt-3" style={{ borderColor: 'var(--store-border)' }}>
              {summary.totals.map(({ currency, amount }) => (
                <div key={currency} className="tienda-ink flex justify-between text-sm font-semibold tabular-nums">
                  <span className="tienda-muted font-medium">Subtotal {currency}</span>
                  <span>{formatCatalogPrice(amount, currency)}</span>
                </div>
              ))}
              {Object.entries(coupon?.discounts || {}).map(([currency, amount]) => (
                <div key={`cupon-${currency}`} className="tienda-accent flex justify-between gap-3 text-sm font-semibold tabular-nums">
                  <span className="min-w-0 truncate">Cupón {coupon.code}</span>
                  <span className="shrink-0">−{formatCatalogPrice(amount, currency)}</span>
                </div>
              ))}
              {(selectedZone || coupon) && (
                <>
                  {selectedZone && (
                    <div className="tienda-muted flex justify-between text-sm font-medium tabular-nums">
                      <span>Mensajería {selectedZone.currency}</span>
                      <span>{formatCatalogPrice(selectedZone.fee, selectedZone.currency)}</span>
                    </div>
                  )}
                  <div className="mt-1 border-t pt-2" style={{ borderColor: 'var(--store-border)' }}>
                    {Object.entries(totalByCurrency).map(([currency, amount]) => (
                      <div key={currency} className="tienda-ink flex justify-between text-base font-extrabold tabular-nums">
                        <span>Total {currency}</span>
                        <span>{formatCatalogPrice(amount, currency)}</span>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>

            {couponField}

            {/* Entrega */}
            <div className="space-y-3 border-t pt-4" style={{ borderColor: 'var(--store-border)' }}>
              <p className="tienda-ink text-sm font-medium">¿Cómo quieres recibir el pedido?</p>
              {bothDelivery ? (
                <div className="grid grid-cols-2 gap-2">
                  <DeliveryOption active={deliveryMethod === 'pickup'} icon={Store} label="Recogida" onClick={() => setDeliveryMethod('pickup')} />
                  <DeliveryOption active={deliveryMethod === 'shipping'} icon={Truck} label="Mensajería" onClick={() => setDeliveryMethod('shipping')} />
                </div>
              ) : (
                <div className="flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-sm font-semibold tienda-ink" style={inputStyle}>
                  {deliveryShipping ? <Truck className="h-4 w-4" aria-hidden="true" /> : <Store className="h-4 w-4" aria-hidden="true" />}
                  {deliveryShipping ? 'Entrega por mensajería' : 'Recogida en tienda'}
                </div>
              )}
              {deliveryMethod === 'shipping' && (
                <div className="space-y-3">
                  {hasZones && (
                    <div className={cn('grid grid-cols-1 gap-3', !isGeneralFlat && 'sm:grid-cols-2')}>
                      <div className="space-y-1.5">
                        <label htmlFor="cart-municipio" className="tienda-ink text-sm font-medium">Municipio</label>
                        <select id="cart-municipio" className={inputCls} style={inputStyle}
                          value={deliveryMunicipio}
                          onChange={(e) => { setDeliveryMunicipio(e.target.value); setDeliveryZonaId('') }}>
                          <option value="">Elige tu municipio</option>
                          {deliverySummary.municipios.map((m) => (
                            <option key={m} value={m}>{m}</option>
                          ))}
                        </select>
                      </div>
                      {!isGeneralFlat && (
                        <div className="space-y-1.5">
                          <label htmlFor="cart-zona" className="tienda-ink text-sm font-medium">Zona</label>
                          <select id="cart-zona" className={inputCls} style={inputStyle}
                            value={deliveryZonaId}
                            disabled={!deliveryMunicipio}
                            onChange={(e) => setDeliveryZonaId(e.target.value)}>
                            <option value="">
                              {deliveryMunicipio ? 'Otra zona (a consultar)' : 'Elige primero el municipio'}
                            </option>
                            {deliverySummary.zonasForMunicipio.map((z) => (
                              <option key={z.id} value={z.id}>
                                {z.zona} — {formatCatalogPrice(z.fee, z.currency)}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <label htmlFor="cart-address" className="tienda-ink text-sm font-medium">Dirección de entrega</label>
                    <textarea id="cart-address" rows={2} maxLength={300} required
                      className="tienda-ink w-full resize-none rounded-xl border bg-white px-3.5 py-2.5 text-[15px] outline-none placeholder:text-stone-400"
                      style={inputStyle} placeholder="Calle, número, entre calles, municipio…"
                      value={deliveryAddress} onChange={(e) => setDeliveryAddress(e.target.value)} />
                  </div>

                  {selectedZone ? (
                    <div className="tienda-accent-soft flex items-center justify-between rounded-xl px-3.5 py-2.5 text-sm">
                      <span className="tienda-ink inline-flex items-center gap-1.5 font-medium">
                        <Truck className="h-4 w-4" aria-hidden="true" /> Mensajería
                      </span>
                      <span className="tienda-ink font-bold tabular-nums">
                        {formatCatalogPrice(selectedZone.fee, selectedZone.currency)}
                      </span>
                    </div>
                  ) : (
                    <p className="tienda-muted text-xs leading-relaxed">
                      {hasZones
                        ? (deliveryMunicipio
                            ? 'Esa zona no está en la lista: el costo de la mensajería te lo confirmaremos por WhatsApp.'
                            : 'Elige tu municipio y zona para ver el costo del envío.')
                        : 'El costo de la mensajería se coordina aparte y te lo confirmaremos por WhatsApp.'}
                    </p>
                  )}
                </div>
              )}
            </div>

            {/* Forma de pago */}
            {payment?.card_number && (
              <PaymentSection
                payment={payment} currencies={currencies} methods={payMethods}
                setMethod={setCurrencyMethod} onProofChange={onProofChange}
              />
            )}

            {/* Datos */}
            <div className="space-y-3 border-t pt-4" style={{ borderColor: 'var(--store-border)' }}>
              <div className="space-y-1.5">
                <label htmlFor="cart-name" className="tienda-ink text-sm font-medium">Tu nombre</label>
                <input id="cart-name" className={inputCls} style={inputStyle} autoComplete="name" maxLength={120} required
                  value={customerName} onChange={(e) => setCustomerName(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="cart-contact" className="tienda-ink text-sm font-medium">Teléfono</label>
                <PhoneCuInput
                  id="cart-contact"
                  wrapperClassName="h-11 rounded-xl bg-white"
                  wrapperStyle={inputStyle}
                  prefixClassName="tienda-muted"
                  className="tienda-ink text-[15px]"
                  placeholder="Ej: 55123456"
                  title="Escribe tu número de 8 dígitos (sin +53)"
                  required
                  pattern="[0-9]{8}"
                  value={customerContact}
                  onChange={setCustomerContact}
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="cart-notes" className="tienda-ink text-sm font-medium">
                  Nota <span className="tienda-muted font-normal">(opcional)</span>
                </label>
                <textarea id="cart-notes" rows={2} maxLength={1000}
                  className="tienda-ink w-full resize-none rounded-xl border bg-white px-3.5 py-2.5 text-[15px] outline-none placeholder:text-stone-400"
                  style={inputStyle} placeholder="Horario preferido, referencias…"
                  value={notes} onChange={(e) => setNotes(e.target.value)} />
              </div>
              {submitError && <p className="text-sm font-medium text-red-600" role="alert">{submitError}</p>}
            </div>
          </div>

          <div className="border-t p-4" style={{ borderColor: 'var(--store-border)' }}>
            <button
              type="submit"
              className="tienda-btn flex h-12 w-full items-center justify-center gap-2 text-sm disabled:opacity-50"
              disabled={submitting || couponPending || missingProofs.length > 0}
            >
              <MessageCircle className="h-4 w-4" aria-hidden="true" />
              {submitting ? 'Enviando…' : 'Enviar pedido'}
            </button>
          </div>
        </form>
      )}
    </>
  )
}
