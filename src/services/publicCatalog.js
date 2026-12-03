import { supabase } from '@/config/supabase'

export async function getPublicCatalog(slug) {
  const { data, error } = await supabase.rpc('get_public_catalog', { p_slug: slug })
  if (error) throw error
  return data
}

export async function submitPublicCatalogOrder({ slug, customerName, customerContact, notes, items }) {
  const { data, error } = await supabase.rpc('submit_public_catalog_order', {
    p_slug: slug,
    p_customer_name: customerName,
    p_customer_contact: customerContact,
    p_notes: notes || null,
    p_items: items.map(({ productId, quantity }) => ({
      product_id: String(productId),
      quantity: String(quantity),
    })),
  })
  if (error) throw error
  return data
}

export async function getCatalogSettings(businessId) {
  const { data, error } = await supabase
    .from('business_settings')
    .select('catalog_enabled, catalog_slug')
    .eq('user_id', businessId)
    .maybeSingle()

  if (error) throw error
  return data || { catalog_enabled: false, catalog_slug: '' }
}

export async function saveCatalogSettings({ businessId, enabled, slug }) {
  if (!businessId) throw new Error('No se pudo identificar el negocio')

  const { data, error } = await supabase
    .from('business_settings')
    .upsert({
      user_id: businessId,
      catalog_enabled: enabled,
      catalog_slug: slug || null,
    }, { onConflict: 'user_id' })
    .select('catalog_enabled, catalog_slug')
    .single()

  if (error) throw error
  return data
}

export async function listCatalogOrders(businessId) {
  const { data: orders, error } = await supabase
    .from('catalog_orders')
    .select('id, order_number, customer_name, customer_contact, notes, status, created_at')
    .eq('business_id', businessId)
    .order('created_at', { ascending: false })
    .limit(50)

  if (error) throw error
  if (!orders?.length) return []

  const { data: items, error: itemsError } = await supabase
    .from('catalog_order_items')
    .select('order_id, product_name, quantity, unit_price, currency, stock_unit')
    .in('order_id', orders.map((order) => order.id))
    .order('id')

  if (itemsError) throw itemsError

  const itemsByOrder = (items || []).reduce((result, item) => {
    result[item.order_id] ||= []
    result[item.order_id].push(item)
    return result
  }, {})

  return orders.map((order) => ({ ...order, items: itemsByOrder[order.id] || [] }))
}

export async function setCatalogOrderStatus(orderId, status) {
  const { data, error } = await supabase.rpc('set_catalog_order_status', {
    p_order_id: orderId,
    p_status: status,
  })
  if (error) throw error
  return data
}
