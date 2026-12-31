import { supabase } from '@/config/supabase'
import { periodWindow } from '@/utils/statsCommon'

// Tope de filas por consulta: suficiente para una PYME en 90 días; si se alcanza se avisa.
export const STATS_ROW_LIMIT = 1000

/** La función de servidor aún no existe en esta base (migración sin aplicar). */
export function isMissingStatsRpc(error) {
  const code = String(error?.code || '')
  return code === 'PGRST202' || code === '42883' || /get_store_orders_for_stats/.test(String(error?.message || ''))
}

/**
 * Pedidos del Sitio Web del periodo (con sus líneas).
 * El titular lee las tablas; quien administra sin ser titular pasa por `get_store_orders_for_stats`
 * (las tablas de pedidos son solo del titular y traen datos del cliente; la función no los devuelve).
 */
export async function listStoreOrdersForStats({ businessId, period, days, isOwner = true }) {
  if (!businessId) return { orders: [], truncated: false }
  // Se piden 2× días: los días anteriores alimentan «frente al periodo anterior».
  const from = periodWindow(period ?? days).prevStart.toISOString()
  if (!isOwner) {
    const { data, error } = await supabase.rpc('get_store_orders_for_stats', { p_from: from })
    if (error) throw error
    const orders = Array.isArray(data) ? data : []
    return { orders, truncated: orders.length >= STATS_ROW_LIMIT }
  }
  const read = (itemColumns) => supabase
    .from('catalog_orders')
    .select(`id, status, created_at, updated_at, delivery_method, delivery_zone_label, catalog_order_items(${itemColumns})`)
    .eq('business_id', businessId)
    .eq('source', 'tienda')
    .gte('created_at', from)
    .order('created_at', { ascending: false })
    .limit(STATS_ROW_LIMIT)
  const itemColumns = 'product_name, quantity, unit_price, currency'
  let { data, error } = await read(`${itemColumns}, discount`)
  // Sin la migración de ofertas y cupones no existe `discount`: se lee como antes.
  if (error?.code === '42703') ({ data, error } = await read(itemColumns))
  if (error) throw error
  const orders = (data || []).map(({ catalog_order_items: items, ...o }) => ({ ...o, items: items || [] }))
  return { orders, truncated: orders.length >= STATS_ROW_LIMIT }
}

/** Ventas del Mostrador del periodo (transactions con source 'mostrador' y sus líneas). */
export async function listPosSalesForStats({ businessId, period, days }) {
  if (!businessId) return { rows: [], truncated: false }
  const { data, error } = await supabase
    .from('transactions')
    .select('id, type, amount, currency, status, date, document_folio, details, sale_items(qty, unit_price, products(name))')
    .eq('user_id', businessId)
    .eq('type', 'income')
    .eq('details->>source', 'mostrador')
    .gte('date', periodWindow(period ?? days).prevStart.toISOString())
    .order('date', { ascending: false })
    .limit(STATS_ROW_LIMIT)
  if (error) throw error
  const rows = data || []
  return { rows, truncated: rows.length >= STATS_ROW_LIMIT }
}
