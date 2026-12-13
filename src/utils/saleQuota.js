// Cupo de venta al cliente (lógica pura, sin React).
//
// `products.sale_quota` = cuántas unidades del stock se ofrecen a clientes
// (Mostrador y tienda web comparten el MISMO cupo). El resto del stock queda
// para consumo interno o venta posterior.
//   · null / vacío  → sin cupo definido: se ofrece todo el stock (como antes).
//   · número ≥ 0    → se ofrece min(cupo, stock). Nunca más que el stock real.
//   · Cada venta (Mostrador o pedido web aceptado) descuenta del cupo y del
//     stock. Reponer stock NO sube el cupo: el dueño lo sube a mano.
// Debe coincidir con private.product_sellable_qty() en SQL.

const MAX_QUOTA = 999999

function toNum(value) {
  if (value == null) return null
  if (typeof value === 'string' && value.trim() === '') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

/** Unidades que ve un cliente (Mostrador/web) sin contar pedidos pendientes. */
export function sellableQty(stock, quota) {
  const s = Math.max(toNum(stock) ?? 0, 0)
  const q = toNum(quota)
  if (q == null) return s
  return Math.max(Math.min(s, q), 0)
}

/**
 * Valida el texto del campo «Cantidad para clientes».
 * Devuelve { value, error, warning }. Vacío = sin cupo. Un cupo por encima del
 * stock actual es solo aviso (el stock puede reponerse); se ofrece lo que haya.
 */
export function parseSaleQuota(raw, stock) {
  const text = raw == null ? '' : String(raw).trim()
  if (text === '') return { value: null, error: null, warning: null }

  if (!/^-?\d+([.,]\d+)?$/.test(text)) {
    return { value: null, error: 'Escribe un número (por ejemplo 8).', warning: null }
  }
  const normalized = text.replace(',', '.')
  const n = Number(normalized)
  if (n < 0) {
    return { value: null, error: 'Debe ser 0 o más.', warning: null }
  }
  if (/\.\d{4,}$/.test(normalized)) {
    return { value: null, error: 'Usa como máximo 3 decimales.', warning: null }
  }
  if (n > MAX_QUOTA) {
    return { value: null, error: 'La cantidad es demasiado grande.', warning: null }
  }

  const s = toNum(stock)
  const warning = s != null && s > 0 && n > s
    ? 'Es más de lo que tienes en stock: los clientes verán solo lo que haya.'
    : null
  return { value: n, error: null, warning }
}

/** Valor a guardar en BD: null si es uso interno, vacío o inválido. */
export function normalizeSaleQuota(isForSale, raw) {
  if (isForSale === false) return null
  const { value, error } = parseSaleQuota(raw, null)
  return error ? null : value
}

/**
 * Estado del cupo para pintar Almacén.
 *   none             uso interno (no se vende)
 *   unset            se vende sin cupo definido (se ofrece todo el stock)
 *   ok               cupo definido y hay existencias
 *   limited_by_stock cupo mayor al stock: se ofrece el stock
 *   exhausted        nada para clientes (cupo 0 o sin stock)
 */
export function saleQuotaStatus(product) {
  if (!product || product.is_for_sale === false) {
    return { kind: 'none', quota: null, offered: 0 }
  }
  const quota = toNum(product.sale_quota)
  const stock = Math.max(toNum(product.stock) ?? 0, 0)
  if (quota == null) return { kind: 'unset', quota: null, offered: stock }
  const offered = sellableQty(stock, quota)
  if (offered <= 0) return { kind: 'exhausted', quota, offered: 0 }
  if (quota > stock) return { kind: 'limited_by_stock', quota, offered }
  return { kind: 'ok', quota, offered }
}
