// «Mis pedidos» del Sitio Web, sin cuentas: el navegador del comprador guarda el código
// de seguimiento (tracking_token) de cada pedido que hizo en esa tienda.
// Lógica pura (el almacenamiento se inyecta) para poder probarla sin navegador.

export const MAX_MY_ORDERS = 20
const TOKEN_RE = /^[A-Za-z0-9_-]{20,64}$/

export const myOrdersKey = (slug) => `gestia:my-orders:${String(slug || '').toLowerCase()}`

export function isTrackingToken(value) {
  return typeof value === 'string' && TOKEN_RE.test(value)
}

function defaultStorage() {
  try { return typeof window !== 'undefined' ? window.localStorage : null } catch { return null }
}

/** Pedidos guardados de esa tienda, del más nuevo al más viejo. Nunca lanza. */
export function readMyOrders(slug, storage = defaultStorage()) {
  if (!storage || !slug) return []
  try {
    const raw = JSON.parse(storage.getItem(myOrdersKey(slug)) || '[]')
    return Array.isArray(raw) ? raw.filter((o) => o && isTrackingToken(o.token)) : []
  } catch {
    return []
  }
}

function write(slug, list, storage) {
  try { storage.setItem(myOrdersKey(slug), JSON.stringify(list)) } catch { /* sin espacio o modo privado */ }
}

/** Guarda un pedido nuevo arriba de la lista (sin duplicados, máximo 20). */
export function rememberOrder(slug, { token, orderNumber = null, createdAt = new Date().toISOString() } = {}, storage = defaultStorage()) {
  if (!storage || !slug || !isTrackingToken(token)) return readMyOrders(slug, storage)
  const rest = readMyOrders(slug, storage).filter((o) => o.token !== token)
  const list = [{ token, orderNumber, createdAt }, ...rest].slice(0, MAX_MY_ORDERS)
  write(slug, list, storage)
  return list
}

/** Quita pedidos que la tienda ya no reconoce (token inexistente). */
export function forgetOrders(slug, tokens = [], storage = defaultStorage()) {
  if (!storage || !slug || !tokens.length) return readMyOrders(slug, storage)
  const drop = new Set(tokens)
  const list = readMyOrders(slug, storage).filter((o) => !drop.has(o.token))
  write(slug, list, storage)
  return list
}

export const orderTrackingPath = (slug, token) => `/tienda/${encodeURIComponent(slug)}/pedido/${token}`
export const myOrdersPath = (slug) => `/tienda/${encodeURIComponent(slug)}/mis-pedidos`

export function orderTrackingUrl(origin, slug, token) {
  if (!origin || !slug || !isTrackingToken(token)) return null
  return `${String(origin).replace(/\/+$/, '')}${orderTrackingPath(slug, token)}`
}

// Estado tal como lo ve el comprador (los únicos estados que existen hoy en la base).
const STATUS = {
  pending: { label: 'Recibido', hint: 'El negocio todavía no lo ha confirmado.', tone: 'pending' },
  accepted: { label: 'Aceptado', hint: 'El negocio confirmó tu pedido.', tone: 'ok' },
  rejected: { label: 'Rechazado', hint: 'El negocio no pudo atender este pedido. Escríbele si tienes dudas.', tone: 'bad' },
}

export function orderStatusInfo(status) {
  return STATUS[status] || { label: 'Sin estado', hint: '', tone: 'pending' }
}

/** Pasos de la línea de estado: Recibido → Aceptado (o Rechazado). */
export function orderSteps(status) {
  const second = status === 'rejected' ? 'Rechazado' : 'Aceptado'
  return [
    { key: 'received', label: 'Recibido', done: true },
    { key: 'decided', label: second, done: status === 'accepted' || status === 'rejected', bad: status === 'rejected' },
  ]
}

/** Totales por moneda (productos + mensajería si la hay en esa moneda). */
export function orderTotals(order) {
  const totals = new Map()
  for (const it of order?.items || []) {
    const cur = it.currency || 'USD'
    totals.set(cur, (totals.get(cur) || 0) + Number(it.unit_price || 0) * Number(it.quantity || 0))
  }
  if (order?.shipping_fee != null && order?.shipping_currency) {
    const cur = order.shipping_currency
    totals.set(cur, (totals.get(cur) || 0) + Number(order.shipping_fee))
  }
  return [...totals.entries()].map(([currency, amount]) => ({ currency, amount: Math.round(amount * 100) / 100 }))
}
