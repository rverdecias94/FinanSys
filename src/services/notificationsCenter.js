import { supabase } from '@/config/supabase'

/**
 * Centro de notificaciones in-app (tablas `notifications`, `notification_preferences`
 * y `user_settings` para el sonido). Scope de la bandeja = negocio: `businessId` es
 * el id del titular. El sonido es por usuario (`userId` = `auth.uid()`).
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
 * Sonido de avisos de este usuario. `localEnabled` cubre la caché / clave vieja
 * para sembrar la fila la primera vez. Sin migración: `{ available: false }`.
 */
export async function getNotificationSound({ userId, localEnabled = false } = {}) {
  if (!userId) return { available: false, enabled: false, persisted: false }
  const { data, error } = await supabase
    .from('user_settings')
    .select('notification_sound')
    .eq('user_id', userId)
    .maybeSingle()
  if (error) {
    if (isMissingNotificationsSchema(error)) {
      return { available: false, enabled: !!localEnabled, persisted: false }
    }
    throw error
  }
  if (data) {
    return { available: true, enabled: data.notification_sound === true, persisted: true }
  }
  if (!localEnabled) {
    return { available: true, enabled: false, persisted: false }
  }
  const saved = await saveNotificationSound({ userId, enabled: true })
  return {
    available: saved.available !== false,
    enabled: true,
    persisted: saved.available !== false,
  }
}

/** Upsert del interruptor de sonido (RLS: solo la propia fila). */
export async function saveNotificationSound({ userId, enabled } = {}) {
  if (!userId) throw new Error('Falta el usuario')
  const { error } = await supabase
    .from('user_settings')
    .upsert(
      {
        user_id: userId,
        notification_sound: !!enabled,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id' },
    )
  if (error) {
    if (isMissingNotificationsSchema(error)) return { available: false }
    throw error
  }
  return { available: true }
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
