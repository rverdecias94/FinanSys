import { supabase } from '@/config/supabase'
import { DEFAULT_GROUPS } from '@/utils/loyalty'

// Fidelización de clientes (plan Élite). Migración: 20270128_customer_loyalty.sql.
// Los grupos los gestiona el titular; el Mostrador solo lee el % para cobrar.

const GROUP_COLUMNS = 'id, name, discount_pct, auto_adjust, min_spend_90d, spend_currency, min_visits_90d, sort, active'

/** 'missing' = migración sin aplicar · 'denied' = sin permiso/plan · 'error' = otro fallo. */
export function loyaltyErrorKind(error) {
  const code = String(error?.code || '')
  if (code === 'PGRST205' || code === 'PGRST202' || code === '42P01' || code === '42883') return 'missing'
  if (code === '42501') return 'denied'
  return 'error'
}

const isMissing = (error) => loyaltyErrorKind(error) === 'missing'

/** Grupos del negocio, ordenados (nivel). Si la tabla no existe todavía, devuelve []. */
export async function listGroups(businessId) {
  if (!businessId) return []
  const { data, error } = await supabase
    .from('customer_groups')
    .select(GROUP_COLUMNS)
    .eq('user_id', businessId)
    .order('sort', { ascending: true })
    .order('discount_pct', { ascending: true })
  if (error) {
    if (isMissing(error)) return []
    throw error
  }
  return data || []
}

export async function createGroup(payload, businessId) {
  const { data, error } = await supabase
    .from('customer_groups')
    .insert({ ...sanitizeGroup(payload), user_id: businessId })
    .select(GROUP_COLUMNS)
    .single()
  if (error) throw error
  return data
}

export async function updateGroup(id, patch, businessId) {
  const { data, error } = await supabase
    .from('customer_groups')
    .update({ ...sanitizeGroup(patch), updated_at: new Date().toISOString() })
    .eq('id', id)
    .eq('user_id', businessId)
    .select(GROUP_COLUMNS)
    .single()
  if (error) throw error
  return data
}

export async function deactivateGroup(id, businessId) {
  const { error } = await supabase
    .from('customer_groups')
    .update({ active: false, updated_at: new Date().toISOString() })
    .eq('id', id)
    .eq('user_id', businessId)
  if (error) throw error
}

/** Crea las plantillas sugeridas (VIP, Frecuente, Mayorista) de una vez. */
export async function seedDefaultGroups(businessId) {
  const rows = DEFAULT_GROUPS.map((g) => ({ ...g, user_id: businessId }))
  const { data, error } = await supabase.from('customer_groups').insert(rows).select(GROUP_COLUMNS)
  if (error) throw error
  return data || []
}

/** Asigna (o quita, con null) el grupo de un contacto. Solo el titular puede (RLS). */
export async function assignGroup({ contactId, groupId, businessId }) {
  const { error } = await supabase
    .from('contacts')
    .update({ loyalty_group_id: groupId || null, updated_at: new Date().toISOString() })
    .eq('id', contactId)
    .eq('user_id', businessId)
  if (error) throw error
}

/** Clientes con su conducta de 90 días (titular + Élite). */
export async function getLoyaltyCustomers() {
  const { data, error } = await supabase.rpc('get_loyalty_customers')
  if (error) throw error
  return data || { customers: [], truncated: false }
}

// Solo los campos válidos, con tipos correctos (el resto lo valida el CHECK de la BD).
function sanitizeGroup(p = {}) {
  const out = {}
  if (p.name != null) out.name = String(p.name).trim().slice(0, 40)
  if (p.discount_pct != null) out.discount_pct = Math.max(0, Math.min(90, Number(p.discount_pct) || 0))
  if (p.auto_adjust != null) out.auto_adjust = Boolean(p.auto_adjust)
  if ('min_spend_90d' in p) out.min_spend_90d = p.min_spend_90d === '' || p.min_spend_90d == null ? null : Number(p.min_spend_90d)
  if ('spend_currency' in p) out.spend_currency = p.spend_currency ? String(p.spend_currency).toUpperCase() : null
  if ('min_visits_90d' in p) out.min_visits_90d = p.min_visits_90d === '' || p.min_visits_90d == null ? null : Math.round(Number(p.min_visits_90d))
  if (p.sort != null) out.sort = Math.round(Number(p.sort) || 0)
  if (p.active != null) out.active = Boolean(p.active)
  return out
}
