import { supabase } from '@/config/supabase'
import { fetchAllRows } from '@/services/fetchAllRows'
import { localDateKey, periodWindow } from '@/utils/statsCommon'
import { cupPerUnit, rateOn } from '@/utils/profitStats'

// Tope de pedidos que devuelve la RPC de Administradores; si se alcanza se avisa.
// El titular lee todas las filas, por tandas.
export const STATS_ROW_LIMIT = 20000

const newestFirst = (column) => (a, b) => new Date(b[column]) - new Date(a[column])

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
  const read = (itemColumns) => fetchAllRows(() => supabase
    .from('catalog_orders')
    .select(`id, status, created_at, updated_at, delivery_method, delivery_zone_label, catalog_order_items(${itemColumns})`)
    .eq('business_id', businessId)
    .eq('source', 'tienda')
    .gte('created_at', from))
  const itemColumns = 'product_name, quantity, unit_price, currency'
  const data = await read(`${itemColumns}, discount`).catch((error) => {
    // Sin la migración de ofertas y cupones no existe `discount`: se lee como antes.
    if (error?.code === '42703') return read(itemColumns)
    throw error
  })
  const orders = data
    .map(({ catalog_order_items: items, ...o }) => ({ ...o, items: items || [] }))
    .sort(newestFirst('created_at'))
  return { orders, truncated: false }
}

/** Ventas del Mostrador del periodo (transactions con source 'mostrador' y sus líneas). */
export async function listPosSalesForStats({ businessId, period, days }) {
  if (!businessId) return { rows: [], truncated: false }
  const from = periodWindow(period ?? days).prevStart.toISOString()
  const rows = await fetchAllRows(() => supabase
    .from('transactions')
    .select('id, type, amount, currency, status, date, document_folio, details, sale_items(qty, unit_price, products(name))')
    .eq('user_id', businessId)
    .eq('type', 'income')
    .eq('details->>source', 'mostrador')
    .gte('date', from))
  return { rows: rows.sort(newestFirst('date')), truncated: false }
}

/**
 * Ventas de productos (Mostrador, Sitio Web y Finanzas) con el costo guardado en cada línea.
 * Trae también el periodo anterior, para comparar.
 */
export async function listSalesForProfit({ businessId, period }) {
  if (!businessId) return []
  // `date` puede ser un día sin hora (medianoche UTC): se pide desde el día, no desde la hora local.
  const from = localDateKey(periodWindow(period).prevStart)
  const rows = await fetchAllRows(() => supabase
    .from('transactions')
    .select('id, currency, status, date, details, sale_items!inner(product_id, qty, unit_price, unit_cost, products(name, avg_cost))')
    .eq('user_id', businessId)
    .eq('type', 'income')
    .neq('status', 'void')
    .gte('date', from))
  return rows.sort((a, b) => new Date(a.date) - new Date(b.date))
}

/**
 * Tasas para «si repones hoy»: la actual y la de la última entrada de cada producto, en CUP por
 * unidad de la otra moneda. Si la entrada no guardó su tasa, se usa la registrada para ese día.
 */
export async function getReplacementRates({ businessId, baseCurrency }) {
  const rateCode = baseCurrency === 'CUP' ? 'USD' : 'CUP'
  const [rateRows, entries] = await Promise.all([
    fetchAllRows(() => supabase
      .from('exchange_rates')
      .select('id, units_per_base, effective_date')
      .eq('user_id', businessId)
      .eq('currency_code', rateCode)),
    fetchAllRows(() => supabase
      .from('movements')
      .select('id, product_id, fx_units_per_base, moved_at')
      .eq('user_id', businessId)
      .eq('type', 'in')
      .is('transaction_id', null)),
  ])
  const history = rateRows
    .map((r) => ({ date: r.effective_date, rate: cupPerUnit(r.units_per_base) }))
    .filter((r) => r.rate)
    .sort((a, b) => b.date.localeCompare(a.date))

  const purchaseRates = {}
  for (const m of entries.sort(newestFirst('moved_at'))) {
    const id = String(m.product_id)
    if (id in purchaseRates) continue
    purchaseRates[id] = cupPerUnit(m.fx_units_per_base) ?? rateOn(history, localDateKey(m.moved_at))
  }
  return {
    currentRate: history[0]?.rate ?? null,
    rateDate: history[0]?.date ?? null,
    foreign: baseCurrency === 'CUP' ? 'USD' : baseCurrency,
    purchaseRates,
  }
}
