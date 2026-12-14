import { supabase } from '@/config/supabase'

/**
 * Centro de notificaciones in-app (tablas `notifications` y `notification_preferences`).
 * Scope = negocio: `businessId` es el id del titular (BusinessContext.businessId).
 */

/** La tabla/función aún no existe en esta base (migración sin aplicar): no es un error de usuario. */
export function isMissingNotificationsSchema(error) {
  const code = error?.code
  return code === '42P01' || code === 'PGRST205' || code === 'PGRST202' || code === '42883'
}

const LIST_COLUMNS =
  'id, business_id, type, title, body, data, action_url, severity, read, read_at, created_at'

/** Últimas notificaciones del negocio. Devuelve `{ available, items }`. */
export async function listNotifications({ businessId, limit = 100 } = {}) {
  if (!businessId) return { available: false, items: [] }
  const { data, error } = await supabase
    .from('notifications')
    .select(LIST_COLUMNS)
    .eq('business_id', businessId)
    .order('created_at', { ascending: false })
    .limit(limit)
  if (error) {
    if (isMissingNotificationsSchema(error)) return { available: false, items: [] }
    throw error
  }
  return { available: true, items: data || [] }
}

export async function countUnreadNotifications({ businessId } = {}) {
  if (!businessId) return 0
  const { count, error } = await supabase
    .from('notifications')
    .select('id', { count: 'exact', head: true })
    .eq('business_id', businessId)
    .eq('read', false)
  if (error) {
    if (isMissingNotificationsSchema(error)) return 0
    throw error
  }
  return count || 0
}

export async function markNotificationsRead(ids) {
  const list = (ids || []).filter(Boolean)
  if (list.length === 0) return
  const { error } = await supabase
    .from('notifications')
    .update({ read: true, read_at: new Date().toISOString() })
    .in('id', list)
    .eq('read', false)
  if (error) throw error
}

export async function markAllNotificationsRead({ businessId } = {}) {
  if (!businessId) return
  const { error } = await supabase
    .from('notifications')
    .update({ read: true, read_at: new Date().toISOString() })
    .eq('business_id', businessId)
    .eq('read', false)
  if (error) throw error
}

/**
 * Borra las notificaciones leídas del negocio (solo el titular; RPC `delete_read_notifications`).
 * Devuelve cuántas borró. Si la función aún no existe en la base, lanza un error con `code`
 * reconocible por `isMissingNotificationsSchema`.
 */
export async function deleteReadNotifications() {
  const { data, error } = await supabase.rpc('delete_read_notifications')
  if (error) throw error
  return Number(data) || 0
}

/** `{ types: { tipo: boolean } }`. Sin fila → objeto vacío (rigen los defaults del catálogo). */
export async function getNotificationPreferences({ businessId } = {}) {
  if (!businessId) return { types: {} }
  const { data, error } = await supabase
    .from('notification_preferences')
    .select('types')
    .eq('business_id', businessId)
    .maybeSingle()
  if (error) {
    if (isMissingNotificationsSchema(error)) return { types: {} }
    throw error
  }
  const types = data?.types && typeof data.types === 'object' ? data.types : {}
  return { types }
}

/** Guarda los switches (solo el titular puede: RLS). */
export async function saveNotificationPreferences({ businessId, types } = {}) {
  if (!businessId) throw new Error('Falta el negocio')
  const { error } = await supabase
    .from('notification_preferences')
    .upsert(
      { business_id: businessId, types: types || {}, updated_at: new Date().toISOString() },
      { onConflict: 'business_id' },
    )
  if (error) throw error
}

/**
 * Crea un aviso detectado en el cliente. Respeta las preferencias en el servidor y es
 * idempotente con `dedupeKey`. Nunca lanza: un aviso fallido no debe romper el flujo.
 */
export async function createBusinessNotification({
  type,
  title,
  body = null,
  data = {},
  actionUrl = null,
  severity = 'info',
  dedupeKey = null,
  requiredPermission = null,
} = {}) {
  try {
    const { data: id, error } = await supabase.rpc('create_business_notification', {
      p_type: type,
      p_title: title,
      p_body: body,
      p_data: data,
      p_action_url: actionUrl,
      p_severity: severity,
      p_dedupe_key: dedupeKey,
      p_required_permission: requiredPermission,
    })
    if (error) return null
    return id || null
  } catch {
    return null
  }
}
