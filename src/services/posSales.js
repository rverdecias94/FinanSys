import { supabase } from '@/config/supabase'

// Tope de filas del historial: suficiente para una PYME; si se alcanza, se avisa en la UI.
export const COUNTER_SALES_LIMIT = 300

/**
 * Ventas del Mostrador para el historial: filas de `transactions` con
 * `details.source = 'mostrador'` (con sus líneas), de más reciente a más antigua.
 * Lo lee el titular/admin (requiere SELECT sobre transactions); el cajero no.
 * No filtra por periodo: es el listado para ver/reimprimir/anular tickets.
 */
export async function listCounterSales(businessId, { limit = COUNTER_SALES_LIMIT } = {}) {
  if (!businessId) return { rows: [], truncated: false }
  const { data, error } = await supabase
    .from('transactions')
    .select('id, amount, currency, status, date, document_folio, details, sale_items(qty, unit_price, products(name, stock_unit))')
    .eq('user_id', businessId)
    .eq('type', 'income')
    .eq('details->>source', 'mostrador')
    .order('date', { ascending: false })
    .limit(limit)
  if (error) throw error
  const rows = data || []
  return { rows, truncated: rows.length >= limit }
}
