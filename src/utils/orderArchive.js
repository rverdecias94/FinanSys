// Pedidos de la tienda: archivo automático de resueltos y paginación de la lista.
// El «archivo» es una vista, no un borrado: el pedido sigue en la base (stock y Finanzas
// ya lo registraron) y se ve en «Archivadas» o «Todos».

export const ARCHIVE_AFTER_DAYS = 30
export const ORDERS_PAGE_SIZE = 10

const DAY_MS = 86_400_000

/** Fecha en que se resolvió el pedido (al aceptar/rechazar se actualiza `updated_at`). */
function resolvedAt(order) {
  const t = new Date(order?.updated_at || order?.created_at || 0).getTime()
  return Number.isFinite(t) ? t : 0
}

/** Resuelto (aceptado o no aceptado) hace 30 días o más. Un pendiente nunca se archiva. */
export function isArchivedOrder(order, now = Date.now()) {
  if (!order || order.status === 'pending') return false
  return now - resolvedAt(order) >= ARCHIVE_AFTER_DAYS * DAY_MS
}

/** Pedidos que muestra cada filtro. Los filtros por estado solo traen los NO archivados. */
export function matchesOrderFilter(order, filter, now = Date.now()) {
  if (filter === 'all') return true
  if (filter === 'archived') return isArchivedOrder(order, now)
  if (isArchivedOrder(order, now)) return false
  return order.status === filter
}

export function countOrdersByFilter(orders, now = Date.now()) {
  const counts = { pending: 0, accepted: 0, rejected: 0, archived: 0, all: orders.length }
  for (const order of orders) {
    if (isArchivedOrder(order, now)) counts.archived += 1
    else if (counts[order.status] != null) counts[order.status] += 1
  }
  return counts
}

/** Corta una lista en páginas. Devuelve la página pedida (ajustada al rango válido). */
export function paginate(list, page, pageSize = ORDERS_PAGE_SIZE) {
  const total = list.length
  const pageCount = Math.max(1, Math.ceil(total / pageSize))
  const current = Math.min(Math.max(1, Number(page) || 1), pageCount)
  const start = (current - 1) * pageSize
  return {
    items: list.slice(start, start + pageSize),
    page: current,
    pageCount,
    total,
    from: total === 0 ? 0 : start + 1,
    to: Math.min(start + pageSize, total),
  }
}
