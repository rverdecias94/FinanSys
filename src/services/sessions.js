import { supabase } from '@/config/supabase'
import { shouldTreatAsOffline } from '@/offline/isNetworkError'
import { deviceLabel } from '@/utils/deviceLabel'
import { NETWORK_BUDGET_MS, withTimeout } from '@/utils/withTimeout'

/**
 * Sesiones activas y ajustes de seguridad (RPC de las migraciones 20270111/20270112).
 *
 * `registerSession`, `touchSession` y `getSecuritySettings` nunca lanzan ni se quedan colgadas: ante
 * un fallo técnico o al agotar el tiempo (la respuesta tardía se ignora) devuelven una respuesta
 * neutra, así que solo un 'blocked' / 'revoked' explícito del servidor puede sacar o bloquear a
 * alguien. El resto de funciones lanza el error.
 */

/** Migración sin aplicar (o caché de esquema de PostgREST sin refrescar). */
const isMissingRpc = (error) => error?.code === 'PGRST202' || error?.code === '42883'

async function call(name, params) {
  const { data, error } = await (params ? supabase.rpc(name, params) : supabase.rpc(name))
  if (error) throw error
  return data
}

async function callOrNeutral(name, params, neutral) {
  try {
    const data = await withTimeout(call(name, params), NETWORK_BUDGET_MS)
    if (data) return data
    console.warn(`[sesiones] ${name} respondió vacío`)
  } catch (error) {
    if (!isMissingRpc(error) && !shouldTreatAsOffline(error)) {
      console.warn(`[sesiones] ${name} falló`, error)
    }
  }
  return neutral
}

/** `{ status: 'ok'|'blocked'|'revoked', cap, sessions }` */
export function registerSession() {
  return callOrNeutral(
    'register_session',
    { p_device_label: deviceLabel(navigator.userAgent) },
    { status: 'ok', cap: null, sessions: [] }
  )
}

/** `{ status: 'ok'|'revoked'|'unregistered' }` */
export function touchSession() {
  return callOrNeutral('touch_session', undefined, { status: 'ok' })
}

/** `{ cap, inactivity_minutes }`; `cap` null = desconocido. */
export function getSecuritySettings() {
  return callOrNeutral('get_security_settings', undefined, { cap: null, inactivity_minutes: 30 })
}

export async function listMySessions() {
  return (await call('list_my_sessions')) || []
}

export async function revokeSession(id) {
  await call('revoke_session', { p_id: id })
}

/** Renombra una sesión propia (apodo). Nombre vacío = quitar el apodo. */
export async function renameSession(id, name) {
  await call('rename_session', { p_id: id, p_name: name ?? '' })
}

export async function adminListSessions({ search = '', limit = 200 } = {}) {
  return (await call('admin_list_sessions', { p_search: search?.trim() || null, p_limit: limit })) || []
}

export async function adminRevokeSession(id) {
  await call('admin_revoke_session', { p_id: id })
}

/** `{ cap_free, cap_premium, cap_ultra, cap_member, inactivity_minutes }` */
export function adminGetSecuritySettings() {
  return call('admin_get_security_settings')
}

/** `values` con las mismas claves que devuelve `adminGetSecuritySettings`. */
export async function adminSetSecuritySettings(values) {
  await call('admin_set_security_settings', {
    p_cap_free: values.cap_free,
    p_cap_premium: values.cap_premium,
    p_cap_ultra: values.cap_ultra,
    p_cap_member: values.cap_member,
    p_inactivity_minutes: values.inactivity_minutes,
  })
}
