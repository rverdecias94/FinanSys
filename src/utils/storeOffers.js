import { parseCalendarDate } from '@/utils/calendarDate'

// Ofertas y cupones del Sitio Web: lógica de pantalla. El precio que se cobra lo calcula SIEMPRE el
// servidor (private.price_store_cart); aquí solo se valida el formulario y se muestra lo que hay.

const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100
const upper = (v) => String(v || '').trim().toUpperCase()

/** «900,50» o «900.50» → 900.5. NaN si no es un número. */
export function parseAmount(text) {
  const clean = String(text ?? '').trim().replace(',', '.')
  return /^\d+(\.\d+)?$/.test(clean) ? Number(clean) : NaN
}

const hasMoreThan2Decimals = (n) => Math.abs(n * 100 - Math.round(n * 100)) > 1e-6

// ── Ofertas ─────────────────────────────────────────────────────────────────

/** Rebaja en %, hacia abajo (no se promete más de lo que es) y como mínimo 1. null si no rebaja. */
export function offerPercent(price, offerPrice) {
  const p = Number(price)
  const o = Number(offerPrice)
  if (!(p > 0) || !(o > 0) || o >= p) return null
  return Math.max(1, Math.floor(((p - o) / p) * 100 + 1e-9))
}

/** active | scheduled | expired | no_effect (el precio normal ya no es mayor, o cambió la moneda). */
export function offerStatus(offer, product, today) {
  if (today > offer.ends_on) return 'expired'
  if (!product
    || upper(product.currency || 'USD') !== upper(offer.currency)
    || !(Number(offer.offer_price) < round2(Number(product.unit_price) || 0))) return 'no_effect'
  return today < offer.starts_on ? 'scheduled' : 'active'
}

/** Lo que queda por unidad al vender a ese precio. null si aún no hay precio válido. */
export function offerMargin(offerPrice, product) {
  const price = typeof offerPrice === 'number' ? offerPrice : parseAmount(offerPrice)
  if (!(price > 0)) return null
  const cost = Number(product?.avg_cost)
  if (!(cost > 0)) return { kind: 'unknown' }
  const diff = round2(price - cost)
  if (diff === 0) return { kind: 'even', amount: 0, cost }
  return { kind: diff > 0 ? 'gain' : 'loss', amount: Math.abs(diff), cost }
}

export function validateOffer(form, product) {
  const errors = {}
  const price = parseAmount(form.price)
  if (!product) errors.product = 'Elige un producto.'
  if (!(price > 0)) errors.price = 'Escribe el precio de oferta.'
  else if (hasMoreThan2Decimals(price)) errors.price = 'Usa como máximo 2 decimales.'
  else if (product && price >= round2(Number(product.unit_price) || 0)) {
    errors.price = 'Debe ser menor que el precio normal.'
  }
  if (!form.startsOn) errors.startsOn = 'Elige el día en que empieza.'
  if (!form.endsOn) errors.endsOn = 'Elige el último día.'
  else if (form.startsOn && form.endsOn < form.startsOn) errors.endsOn = 'No puede terminar antes de empezar.'
  if (Object.keys(errors).length) return { errors, value: null }
  return {
    errors,
    value: { offer_price: price, currency: upper(product.currency || 'USD'), starts_on: form.startsOn, ends_on: form.endsOn },
  }
}

/** En la tienda, los productos en oferta van primero (orden estable). */
export function offersFirst(products) {
  const onOffer = (p) => p.list_price != null
  return [...products.filter(onOffer), ...products.filter((p) => !onOffer(p))]
}

const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']

export function formatDay(isoDate) {
  const d = parseCalendarDate(isoDate)
  return d ? `${d.getDate()} ${MONTHS[d.getMonth()]}` : ''
}

export function formatOfferEnd(isoDate, today) {
  if (!isoDate) return ''
  return isoDate === today ? 'Solo hoy' : `Hasta el ${formatDay(isoDate)}`
}

// ── Cupones ─────────────────────────────────────────────────────────────────

/** Mayúsculas, sin acentos, espacios ni símbolos: lo que se guarda y lo que se compara. */
export function normalizeCouponCode(text) {
  return String(text || '').normalize('NFD').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20)
}

/** active | paused | expired | used_up */
export function couponStatus(coupon, uses, today) {
  if (today > coupon.ends_on) return 'expired'
  if (coupon.max_uses != null && Number(uses) >= Number(coupon.max_uses)) return 'used_up'
  return coupon.is_active ? 'active' : 'paused'
}

export function validateCoupon(form, today) {
  const errors = {}
  const code = normalizeCouponCode(form.code)
  const value = parseAmount(form.value)
  const fixed = form.kind === 'amount'
  const min = parseAmount(form.minPurchase)
  const usesText = String(form.maxUses ?? '').trim()

  if (code.length < 4) errors.code = 'Usa entre 4 y 20 letras o números.'
  if (fixed) {
    if (!(value > 0)) errors.value = 'Escribe cuánto descuenta.'
    else if (hasMoreThan2Decimals(value)) errors.value = 'Usa como máximo 2 decimales.'
    if (!form.currency) errors.currency = 'Elige la moneda.'
    if (!(min > 0)) errors.minPurchase = 'Escribe la compra mínima.'
    else if (hasMoreThan2Decimals(min)) errors.minPurchase = 'Usa como máximo 2 decimales.'
    else if (value > 0 && min <= value) errors.minPurchase = 'Debe ser mayor que el descuento.'
  } else if (!(value >= 1 && value <= 90) || hasMoreThan2Decimals(value)) {
    errors.value = 'Escribe un número entre 1 y 90.'
  }
  if (!form.endsOn) errors.endsOn = 'Elige el último día.'
  else if (form.endsOn < today) errors.endsOn = 'Ese día ya pasó.'
  if (usesText && !/^[1-9]\d{0,5}$/.test(usesText)) errors.maxUses = 'Escribe un número entero, o déjalo vacío.'

  if (Object.keys(errors).length) return { errors, value: null }
  return {
    errors,
    value: {
      code,
      kind: fixed ? 'amount' : 'percent',
      value,
      currency: fixed ? upper(form.currency) : null,
      min_purchase: fixed ? min : null,
      ends_on: form.endsOn,
      max_uses: usesText ? Number(usesText) : null,
    },
  }
}

/** Productos que quedarían por debajo del costo con ese %, sin los que ya están en oferta. */
export function productsBelowCost(products, percent, offerProductIds = new Set()) {
  const pct = Number(percent)
  if (!(pct > 0)) return []
  return (products || []).filter((p) => !offerProductIds.has(p.id)
    && Number(p.avg_cost) > 0
    && offerMargin(round2((Number(p.unit_price) || 0) * (1 - pct / 100)), p)?.kind === 'loss')
}

// ── Carrito ─────────────────────────────────────────────────────────────────

/** Identifica el contenido y los precios del carrito: si cambia, el cupón se vuelve a consultar. */
export function cartItemsKey(lines) {
  return (lines || []).map((l) => `${l.id}:${l.quantity}:${l.unit_price}`).join('|')
}

/** Totales a mostrar: los del servidor si hay cupón aplicado; si no, los del carrito. */
export function quoteTotals(totals, quote) {
  if (!quote?.coupon) return totals
  return totals.map(({ currency, amount }) => ({ currency, amount: Number(quote.totals?.[currency] ?? amount) }))
}

/**
 * Total por moneda que vio el comprador ({ CUP: 1800 }). Viaja como COMPROBACIÓN: el servidor no lo
 * cobra; si no coincide con su cálculo, avisa en vez de crear un pedido con otro precio.
 */
export function expectedTotals(lines, quote = null) {
  if (quote?.coupon) {
    return Object.fromEntries(Object.entries(quote.totals || {}).map(([c, a]) => [c, Number(a)]))
  }
  const by = {}
  for (const l of lines || []) {
    by[l.currency] = (by[l.currency] || 0) + round2(Number(l.unit_price) || 0) * Number(l.quantity)
  }
  return Object.fromEntries(Object.entries(by).map(([c, a]) => [c, round2(a)]))
}
