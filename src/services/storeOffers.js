import { supabase } from '@/config/supabase'
import { fetchAllRows } from '@/services/fetchAllRows'

// Ofertas y cupones del Sitio Web (migración 20270122). RLS: solo el titular; crear y editar exige
// plan Élite en el servidor.

/** Las tablas aún no existen en esta base (migración sin aplicar). */
export function isMissingOffersError(error) {
  const code = String(error?.code || '')
  return code === '42P01' || code === 'PGRST205' || code === 'PGRST200'
}

/** El servidor rechazó crear o editar porque el negocio no tiene Élite activo. */
export const isPlanBlockedError = (error) => error?.code === '42501'

/** Ya hay un cupón con ese código en el negocio. */
export const isDuplicateCodeError = (error) => error?.code === '23505'

const run = async (query) => {
  const { data, error } = await query
  if (error) throw error
  return data
}

/** Productos que se venden en la web, con lo necesario para elegir precio y avisar de pérdidas. */
export async function listOfferProducts(businessId) {
  const rows = await fetchAllRows(() => supabase
    .from('products')
    .select('id, name, unit_price, currency, avg_cost, stock_unit')
    .eq('user_id', businessId)
    .eq('is_for_sale', true)
    .in('sale_channel', ['all', 'store']))
  return rows.sort((a, b) => (a.name || '').localeCompare(b.name || '', 'es', { sensitivity: 'base' }))
}

export async function listStoreOffers(businessId) {
  return await run(supabase
    .from('store_offers')
    .select('id, product_id, offer_price, currency, starts_on, ends_on, products(name, unit_price, currency, avg_cost, stock_unit)')
    .eq('user_id', businessId)
    .order('ends_on')) || []
}

/** Una oferta por producto: guardar sobre un producto que ya la tiene la reemplaza. */
export async function saveStoreOffer({ businessId, productId, value }) {
  return run(supabase
    .from('store_offers')
    .upsert({ user_id: businessId, product_id: productId, ...value }, { onConflict: 'user_id,product_id' })
    .select('id')
    .single())
}

export async function deleteStoreOffer(id) {
  return run(supabase.from('store_offers').delete().eq('id', id))
}

/** Cupones con `uses` = pedidos que lo usaron y no fueron rechazados. */
export async function listStoreCoupons(businessId) {
  const rows = await run(supabase
    .from('store_coupons')
    .select('id, code, kind, value, currency, min_purchase, ends_on, max_uses, is_active, catalog_orders(count)')
    .eq('user_id', businessId)
    .neq('catalog_orders.status', 'rejected')
    .order('created_at', { ascending: false }))
  return (rows || []).map(({ catalog_orders: orders, ...c }) => ({ ...c, uses: Number(orders?.[0]?.count) || 0 }))
}

export async function saveStoreCoupon({ businessId, id = null, value }) {
  if (id) {
    // El código no se cambia: ya puede estar repartido entre clientes.
    const rest = { ...value }
    delete rest.code
    return run(supabase.from('store_coupons').update(rest).eq('id', id).select('id').single())
  }
  return run(supabase.from('store_coupons').insert({ user_id: businessId, ...value }).select('id').single())
}

export async function setStoreCouponActive(id, isActive) {
  return run(supabase.from('store_coupons').update({ is_active: isActive }).eq('id', id).select('id').single())
}

export async function deleteStoreCoupon(id) {
  return run(supabase.from('store_coupons').delete().eq('id', id))
}
