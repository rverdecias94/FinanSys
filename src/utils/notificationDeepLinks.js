/**
 * Enlaces de notificaciones: ruta + pestaña (?tab=) + sección (#ancla).
 * Los avisos viejos en BD se reescriben en cliente con resolveNotificationUrl.
 */

export const NOTIFICATION_ANCHORS = {
  tiposCambio: 'tipos-cambio',
  seccionesReporte: 'secciones-reporte',
  almacenProductos: 'almacen-productos',
  almacenMovimientos: 'almacen-movimientos',
  finanzasMovimientos: 'finanzas-movimientos',
  repeticionesFinanzas: 'repeticiones-finanzas',
  equipoMiembros: 'equipo-miembros',
  planEstado: 'plan-estado',
  adminSolicitudes: 'admin-solicitudes',
  adminNegocios: 'admin-negocios',
  tiendaPedidos: 'tienda-pedidos',
}

export function productAnchor(productId) {
  return `producto-${productId}`
}

export function orderAnchor(orderId) {
  return `pedido-${orderId}`
}

export function transactionAnchor(transactionId) {
  return `movimiento-${transactionId}`
}

/** Extrae el id de un ancla `#prefijo-uuid` (o devuelve null). */
export function parseDeepLinkId(hash, prefix) {
  if (!hash || hash.length < 2 || !prefix) return null
  let raw = hash.startsWith('#') ? hash.slice(1) : hash
  try { raw = decodeURIComponent(raw) } catch { /* tal cual */ }
  const head = `${prefix}-`
  return raw.startsWith(head) ? raw.slice(head.length) : null
}

function storeOrderUrl(orderId) {
  const base = '/sitio-web?tab=orders'
  return orderId ? `${base}#${orderAnchor(orderId)}` : `${base}#${NOTIFICATION_ANCHORS.tiendaPedidos}`
}

function stockUrl(productId, { prepared } = {}) {
  const base = prepared ? '/sitio-web?tab=products' : '/almacen?tab=products'
  const section = productId ? productAnchor(productId) : NOTIFICATION_ANCHORS.almacenProductos
  return `${base}#${section}`
}

/** URL nueva al crear el aviso (SQL o cliente). */
export function notificationActionUrl(type, data = {}, { prepared = false } = {}) {
  const d = data && typeof data === 'object' ? data : {}
  const pid = d.product_id
  const oid = d.order_id
  const tid = d.transaction_id

  switch (type) {
    case 'store_order_new':
    case 'store_order_shipping':
    case 'store_order_decision':
      return storeOrderUrl(oid)
    case 'stock_out':
    case 'stock_low':
      return stockUrl(pid, { prepared })
    case 'member_stock_activity':
      return `/almacen?tab=movements#${NOTIFICATION_ANCHORS.almacenMovimientos}`
    case 'member_finance_activity':
    case 'recurring_auto_registered':
      return tid
        ? `/finanzas?vista=movimientos#${transactionAnchor(tid)}`
        : `/finanzas?vista=movimientos#${NOTIFICATION_ANCHORS.finanzasMovimientos}`
    case 'recurring_due':
      return `/finanzas#${NOTIFICATION_ANCHORS.repeticionesFinanzas}`
    case 'member_joined':
      return `/cuenta/equipo#${NOTIFICATION_ANCHORS.equipoMiembros}`
    case 'plan_payment_confirmed':
    case 'plan_cycle':
      return `/cuenta/plan#${NOTIFICATION_ANCHORS.planEstado}`
    case 'admin_new_business':
      return `/admin/planes?tab=businesses#${NOTIFICATION_ANCHORS.adminNegocios}`
    case 'admin_payment_request':
      return `/admin/planes?tab=requests#${NOTIFICATION_ANCHORS.adminSolicitudes}`
    case 'fx_rate_missing':
      return `/cuenta/monedas#${NOTIFICATION_ANCHORS.tiposCambio}`
    default:
      return null
  }
}

function isPreparedStockUrl(url) {
  return /tab=products|\/sitio-web/.test(url || '')
}

function stripHash(url) {
  const i = (url || '').indexOf('#')
  return i === -1 ? url : url.slice(0, i)
}

/**
 * Destino al pulsar una notificación (campana o toast).
 * Reescribe rutas antiguas usando type + data.
 */
export function resolveNotificationUrl(n) {
  if (!n?.action_url) return null
  let url = String(n.action_url).trim()
  const type = n.type
  const data = n.data || {}

  if (typeof type === 'string' && type.startsWith('store_order') && url === '/mi-tienda') {
    url = '/sitio-web?tab=orders'
  }
  url = url.replace(/^\/mi-tienda(?=$|[?#])/, '/sitio-web')

  const fresh = notificationActionUrl(type, data, {
    prepared: isPreparedStockUrl(url),
  })

  if (fresh && (url === stripHash(fresh) || url === '/almacen' || url === '/finanzas' || url === '/admin/planes' || url === '/cuenta/equipo' || url === '/cuenta/plan' || url === '/cuenta/monedas')) {
    return fresh
  }

  if ((type === 'stock_out' || type === 'stock_low') && data.product_id && !url.includes('#')) {
    return stockUrl(data.product_id, { prepared: isPreparedStockUrl(url) })
  }
  if (typeof type === 'string' && type.startsWith('store_order') && data.order_id && !url.includes('#pedido-')) {
    return storeOrderUrl(data.order_id)
  }
  if (
    (type === 'member_finance_activity' || type === 'recurring_auto_registered')
    && data.transaction_id
    && !url.includes('#movimiento-')
  ) {
    return `/finanzas?vista=movimientos#${transactionAnchor(data.transaction_id)}`
  }
  if (type === 'member_stock_activity' && url === '/almacen') {
    return notificationActionUrl(type)
  }
  if (type === 'member_joined' && url === '/cuenta/equipo') {
    return notificationActionUrl(type)
  }
  if ((type === 'plan_payment_confirmed' || type === 'plan_cycle') && url === '/cuenta/plan') {
    return notificationActionUrl(type)
  }
  if (type === 'admin_payment_request' && url === '/admin/planes') {
    return notificationActionUrl(type)
  }
  if (type === 'admin_new_business' && url === '/admin/planes') {
    return notificationActionUrl(type)
  }
  if (type === 'fx_rate_missing' && url === '/cuenta/monedas') {
    return notificationActionUrl(type)
  }
  if (type === 'recurring_due' && url === '/finanzas') {
    return notificationActionUrl(type)
  }

  if (typeof type === 'string' && type.startsWith('store_order') && !url.includes('#')) {
    return storeOrderUrl(data.order_id)
  }

  return url
}