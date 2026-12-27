import { supabase } from '@/config/supabase'

// Clientes (plan Élite). Migración: 20270123_customer_history.sql.
// La base exige titular + Élite; aquí solo se leen sus resúmenes.

export async function getCustomers() {
  const { data, error } = await supabase.rpc('get_customers')
  if (error) throw error
  return data || { business_name: null, customers: [], unassigned: 0, truncated: false }
}

export async function getCustomerDetail(key) {
  const { data, error } = await supabase.rpc('get_customer_detail', { p_key: key })
  if (error) throw error
  return data || { names: [], top_products: [], purchases: [] }
}

/** 'missing' = migración sin aplicar · 'denied' = sin Élite o no es titular · 'error' = otro fallo. */
export function customersErrorKind(error) {
  const code = String(error?.code || '')
  if (code === 'PGRST202' || code === '42883') return 'missing'
  if (code === '42501') return 'denied'
  return 'error'
}

/**
 * Quita a alguien de la lista sin tocar sus ventas: sus contactos quedan inactivos o, si solo
 * compró por la web, se guarda uno inactivo con su teléfono (la regla vive en `get_customers`).
 */
export async function hideCustomer({ customer, businessId }) {
  const ids = customer.contact_ids || []
  const { error } = ids.length > 0
    ? await supabase.from('contacts')
      .update({ is_active: false, updated_at: new Date().toISOString() })
      .eq('user_id', businessId)
      .in('id', ids)
    : await supabase.from('contacts')
      .insert({ user_id: businessId, name: customer.name, kind: 'cliente', phone: `+${customer.phone}`, is_active: false })
  if (error) throw error
}
