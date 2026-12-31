import { supabase } from '@/config/supabase'
import { localDigits, phoneKey } from '@/utils/phoneCu'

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

/**
 * Compradores conocidos por sus pedidos web (`catalog_orders`) cuyo teléfono coincide, para que el
 * Mostrador también encuentre a quien compró por la tienda y aún no es contacto. Devuelve personas
 * únicas (por teléfono) con `fromStore: true` y sin id (todavía no es contacto).
 *
 * Solo el titular puede leer `catalog_orders` (RLS `business_id = auth.uid()`); un miembro recibe
 * lista vacía y el Mostrador cae a buscar solo en Contactos. No depende del plan (no usa get_customers).
 */
export async function searchStoreBuyersByPhone({ phone, limit = 8 } = {}) {
  const local = localDigits(phone)
  if (local.length < 4) return []
  const pattern = `%${local.split('').join('%')}%`
  const want = phoneKey(phone) // teléfono completo → coincidencia exacta de persona
  const { data, error } = await supabase
    .from('catalog_orders')
    .select('customer_name, customer_contact, created_at')
    .ilike('customer_contact', pattern)
    .order('created_at', { ascending: false })
    .limit(200)
  if (error || !Array.isArray(data)) return []
  const seen = new Set()
  const out = []
  for (const o of data) {
    const key = phoneKey(o.customer_contact)
    if (!key) continue
    if (want ? key !== want : !key.includes(local)) continue
    if (seen.has(key)) continue
    seen.add(key)
    out.push({
      id: null,
      name: String(o.customer_name || '').trim() || 'Cliente',
      phone: o.customer_contact,
      fromStore: true,
    })
    if (out.length >= limit) break
  }
  return out
}

/**
 * Como `searchStoreBuyersByPhone`, pero buscando por NOMBRE (el campo del Mostrador promete
 * «Nombre o teléfono»). Personas únicas por teléfono; si no hay teléfono, por nombre.
 * Solo el titular lee `catalog_orders` (RLS); un miembro recibe lista vacía.
 */
export async function searchStoreBuyersByName({ name, limit = 8 } = {}) {
  const term = String(name || '').trim()
  if (term.length < 2) return []
  const { data, error } = await supabase
    .from('catalog_orders')
    .select('customer_name, customer_contact, created_at')
    .ilike('customer_name', `%${term}%`)
    .order('created_at', { ascending: false })
    .limit(200)
  if (error || !Array.isArray(data)) return []
  // Una persona = un nombre. La misma persona puede tener varias filas (teléfono con/sin +53,
  // un email o un número inválido en el campo teléfono): se juntan por nombre y gana la fila con
  // teléfono válido (es la que sirve para enlazar la venta).
  const byName = new Map()
  for (const o of data) {
    const nm = String(o.customer_name || '').trim()
    if (!nm) continue
    const key = nm.toLowerCase()
    const phone = o.customer_contact || ''
    const prev = byName.get(key)
    if (!prev) byName.set(key, { id: null, name: nm, phone, fromStore: true })
    else if (!phoneKey(prev.phone) && phoneKey(phone)) prev.phone = phone
  }
  return [...byName.values()].slice(0, limit)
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
