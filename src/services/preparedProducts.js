// Servicio de productos ELABORADOS (café, comida). Ver utils/preparedProducts.js.
//
// Un elaborado es una fila de `products` con `is_prepared = true`; su `stock` es un
// contador que el titular ajusta a mano. Todo lo demás (venta, Finanzas, movimientos)
// lo hace la tubería de siempre. Hasta que la migración 20261215 esté aplicada la
// columna no existe: `supportsPreparedProducts()` lo detecta y la UI se degrada.

import { supabase } from '@/config/supabase'

const STORAGE_KEY = 'gestia.preparedSupported'

let supported = null // true | false | null (sin saber)
let probing = null

function readSticky() {
  try { return localStorage.getItem(STORAGE_KEY) === '1' } catch { return false }
}
function writeSticky() {
  try { localStorage.setItem(STORAGE_KEY, '1') } catch { /* sin almacenamiento */ }
}

/** Solo para tests. */
export function resetPreparedSupport() {
  supported = null
  probing = null
  try { localStorage.removeItem(STORAGE_KEY) } catch { /* sin almacenamiento */ }
}

/**
 * ¿La BD ya tiene `products.is_prepared`? Se consulta una vez por sesión.
 * Un fallo de red no se guarda como «no»: si ya se vio la columna antes (marca en
 * localStorage) se sigue asumiendo que existe, para no mostrar elaborados en Almacén.
 */
export async function supportsPreparedProducts() {
  if (supported !== null) return supported
  if (probing) return probing
  probing = (async () => {
    try {
      const { error } = await supabase.from('products').select('is_prepared').limit(1)
      if (!error) {
        supported = true
        writeSticky()
        return true
      }
      if (error.code === '42703' || /is_prepared/i.test(error.message || '')) {
        supported = false
        return false
      }
      return readSticky()
    } catch {
      return readSticky()
    } finally {
      probing = null
    }
  })()
  return probing
}

/** Mensaje claro cuando la migración todavía no está aplicada. */
export function isPreparedMissingError(error) {
  return error?.code === '42703' && /is_prepared|sale_channel/i.test(error?.message || '')
}

/**
 * Vistas de Almacén: oculta los elaborados.
 *   const hide = await supportsPreparedProducts()
 *   q = excludePrepared(q, hide)
 * Es síncrona a propósito: devolver un builder desde una función async lo
 * «esperaría» (ejecutaría la consulta) sin querer. `column` = la columna del
 * producto en la consulta (p. ej. 'products.is_prepared' en movimientos).
 */
export function excludePrepared(q, hide, column = 'is_prepared') {
  return hide ? q.eq(column, false) : q
}

const PREPARED_COLUMNS =
  'id, name, category, description, unit_price, currency, stock, min_stock, stock_unit, avg_cost, is_for_sale, is_prepared, sale_channel, image_url, updated_at'

export async function listPreparedProducts(businessId) {
  if (!businessId) throw new Error('Falta el negocio')
  const { data, error } = await supabase
    .from('products')
    .select(PREPARED_COLUMNS)
    .eq('user_id', businessId)
    .eq('is_prepared', true)
    .order('name')
    .limit(300)
  if (error) throw error
  return data || []
}

export async function createPreparedProduct(payload, businessId) {
  if (!businessId) throw new Error('Falta el negocio')
  const { data, error } = await supabase
    .from('products')
    .insert({ ...payload, user_id: businessId })
    .select(PREPARED_COLUMNS)
    .single()
  if (error) throw error
  return data
}

export async function updatePreparedProduct(id, patch, businessId) {
  const { data, error } = await supabase
    .from('products')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', id)
    .eq('user_id', businessId)
    .eq('is_prepared', true)
    .select(PREPARED_COLUMNS)
    .single()
  if (error) throw error
  return data
}

/** «Actualizar existencias de hoy»: fija el contador (no suma). */
export async function setPreparedCounter(id, value, businessId) {
  return updatePreparedProduct(id, { stock: value }, businessId)
}

export async function deletePreparedProduct(id, businessId) {
  const { error } = await supabase
    .from('products')
    .delete()
    .eq('id', id)
    .eq('user_id', businessId)
    .eq('is_prepared', true)
  if (error) throw error
}

/** El producto ya tiene ventas/pedidos: no se puede borrar, solo pausar. */
export function isPreparedDeleteBlocked(error) {
  return error?.code === '23503'
}
