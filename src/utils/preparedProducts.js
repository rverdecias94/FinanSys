// Productos ELABORADOS (café, comida): lógica pura, sin React.
//
// Un elaborado es una fila de `products` con `is_prepared = true`. Su `stock` es
// un CONTADOR que el titular ajusta a mano («hoy preparé 30»); al venderse baja
// por la misma tubería de siempre (tienda / Mostrador / Finanzas). Sin recetas ni
// consumo de insumos. Almacén, valoración, reposición y reportes de stock los
// IGNORAN (`filterWarehouseProducts` y el filtro `is_prepared=false` de servicios).
// `sale_channel` decide dónde se vende: tienda web, Mostrador o ambos.

import { PREPARED_STOCK_UNITS, normalizeStockUnit } from './stockUnit'

export const SALE_CHANNELS = [
  { value: 'all', label: 'Tienda y Mostrador', hint: 'Lo ven los clientes en la tienda y lo cobras en el Mostrador.' },
  { value: 'store', label: 'Solo tienda', hint: 'Solo aparece en la tienda web.' },
  { value: 'counter', label: 'Solo Mostrador', hint: 'Solo lo cobras en el Mostrador; no sale en la tienda web.' },
]

export const PREPARED_CATEGORIES = ['Comida', 'Bebidas', 'Café', 'Postres', 'Otros']

export const DEFAULT_PREPARED_LOW_QTY = 5
const MAX_COUNTER = 999999

const CHANNEL_VALUES = new Set(SALE_CHANNELS.map((c) => c.value))

export function normalizeSaleChannel(value) {
  return CHANNEL_VALUES.has(value) ? value : 'all'
}

export function saleChannelLabel(value) {
  return SALE_CHANNELS.find((c) => c.value === normalizeSaleChannel(value))?.label ?? 'Tienda y Mostrador'
}

/** ¿Se ofrece en la tienda web? Sin columna (BD antigua) = sí, como siempre. */
export function channelAllowsStore(channel) {
  const ch = normalizeSaleChannel(channel)
  return ch === 'all' || ch === 'store'
}

/** ¿Se cobra en el Mostrador? Sin columna (BD antigua) = sí, como siempre. */
export function channelAllowsCounter(channel) {
  const ch = normalizeSaleChannel(channel)
  return ch === 'all' || ch === 'counter'
}

export function isPrepared(product) {
  return product?.is_prepared === true
}

/** Quita los elaborados de una lista de productos (vistas de Almacén). */
export function filterWarehouseProducts(list) {
  return (list || []).filter((p) => !isPrepared(p))
}

function toNumber(value) {
  if (value == null) return null
  if (typeof value === 'string' && value.trim() === '') return null
  const n = Number(String(value).trim().replace(',', '.'))
  return Number.isFinite(n) ? n : null
}

/** Valida «cuántos tengo hoy». Devuelve { value, error }. */
export function parseCounter(raw) {
  const text = raw == null ? '' : String(raw).trim()
  if (text === '') return { value: null, error: 'Escribe cuántos tienes hoy (puede ser 0).' }
  if (!/^\d+([.,]\d+)?$/.test(text)) return { value: null, error: 'Escribe un número, por ejemplo 30.' }
  const normalized = text.replace(',', '.')
  if (/\.\d{4,}$/.test(normalized)) return { value: null, error: 'Usa como máximo 3 decimales.' }
  const n = Number(normalized)
  if (n > MAX_COUNTER) return { value: null, error: 'La cantidad es demasiado grande.' }
  return { value: n, error: null }
}

/**
 * Estado del contador para pintar «Quedan N».
 *   out  agotado (0 o menos)
 *   low  queda poco (≤ umbral `min_stock`, por defecto 5; umbral 0 = nunca «poco»)
 *   ok   hay de sobra
 */
export function preparedStatus(product) {
  const remaining = Math.max(toNumber(product?.stock) ?? 0, 0)
  if (remaining <= 0) return { kind: 'out', remaining: 0 }
  const raw = toNumber(product?.min_stock)
  const threshold = raw == null ? DEFAULT_PREPARED_LOW_QTY : raw
  if (threshold > 0 && remaining <= threshold) return { kind: 'low', remaining }
  return { kind: 'ok', remaining }
}

/** Texto «Quedan 18 tazas» / «Última taza» / «Agotado». */
export function preparedRemainingLabel(product, unitShort, unitPlural) {
  const { kind, remaining } = preparedStatus(product)
  if (kind === 'out') return 'Agotado'
  if (remaining === 1) return `Queda 1 ${unitShort}`
  return `Quedan ${remaining} ${unitPlural}`
}

/**
 * Valida el formulario de alta/edición de un elaborado.
 * form: { name, price, currency, category, stock_unit, counter, sale_channel, min_stock, cost }
 * Devuelve { errors, payload } — payload es null si hay errores.
 * El stock (`counter`) solo se incluye si viene en el formulario (en edición el
 * contador se ajusta aparte, con «Actualizar hoy»).
 */
export function validatePreparedForm(form, { requireCounter = true } = {}) {
  const errors = {}
  const name = String(form?.name ?? '').trim()
  if (!name) errors.name = 'Escribe el nombre.'
  else if (name.length > 80) errors.name = 'Usa 80 letras como máximo.'

  const price = toNumber(form?.price)
  if (price == null || price <= 0) errors.price = 'Escribe un precio mayor que 0.'

  const currency = String(form?.currency ?? '').trim()
  if (!currency) errors.currency = 'Elige la moneda.'

  const category = String(form?.category ?? '').trim()
  if (!category) errors.category = 'Elige una categoría.'

  let stock
  if (requireCounter || form?.counter !== undefined) {
    const counter = parseCounter(form?.counter)
    if (counter.error) errors.counter = counter.error
    else stock = counter.value
  }

  let minStock = DEFAULT_PREPARED_LOW_QTY
  if (String(form?.min_stock ?? '').trim() !== '') {
    const m = toNumber(form.min_stock)
    if (m == null || m < 0) errors.min_stock = 'Escribe 0 o un número mayor.'
    else minStock = m
  }

  let cost = 0
  if (String(form?.cost ?? '').trim() !== '') {
    const c = toNumber(form.cost)
    if (c == null || c < 0) errors.cost = 'Escribe 0 o un número mayor.'
    else cost = c
  }

  if (Object.keys(errors).length) return { errors, payload: null }

  const payload = {
    name,
    unit_price: price,
    currency,
    category,
    stock_unit: normalizeStockUnit(form?.stock_unit),
    units_per_box: null,
    min_stock: minStock,
    avg_cost: cost,
    is_for_sale: true,
    is_prepared: true,
    sale_channel: normalizeSaleChannel(form?.sale_channel),
    sale_quota: null,
  }
  if (stock !== undefined) payload.stock = stock
  return { errors: {}, payload }
}

export { PREPARED_STOCK_UNITS }
