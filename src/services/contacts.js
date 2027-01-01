import { supabase } from '@/config/supabase'
import { withCrud } from '@/services/notifyWrap'
import { getEffectiveUserId } from '@/services/team'

// Servicio de Contactos (clientes/proveedores) — Fase 1 del roadmap contable.
// Mismas convenciones que almacen.js: filtra por el owner efectivo, paginado
// {data,count}, withCrud para toasts y logAction para auditoría.

// website/address llegan con la migración 20261212_contacts_website_address.sql.
// Si la BD aún no tiene las columnas, se guarda el resto del contacto sin ellas
// (los contactos actuales nunca dejan de poder guardarse).
const OPTIONAL_COLUMNS = ['website', 'address']

function isMissingOptionalColumn(error) {
  if (!error) return false
  const msg = String(error.message || '')
  const mentions = OPTIONAL_COLUMNS.some((c) => msg.includes(c))
  return (error.code === 'PGRST204' || error.code === '42703') && mentions
}

function withoutOptionalColumns(row) {
  const copy = { ...row }
  for (const c of OPTIONAL_COLUMNS) delete copy[c]
  return copy
}

export async function listContacts({
  page = 1,
  pageSize = 5,
  search = '',
  phone = '',
  kind = 'all',
  includeEmpleados = false,
  userId,
  businessId,
} = {}) {
  if (!userId) throw new Error('No se pudo identificar tu cuenta. Vuelve a iniciar sesión.')
  const effectiveUserId = getEffectiveUserId(userId, businessId)

  let q = supabase
    .from('contacts')
    .select('*', { count: 'exact' })
    .eq('user_id', effectiveUserId)
    .eq('is_active', true)
    .order('created_at', { ascending: false })
    .order('name', { ascending: true })

  if (search) q = q.ilike('name', `%${search}%`)
  // Teléfonos guardados con o sin espacios: los dígitos en orden (quien llama afina el resultado).
  const phoneDigits = String(phone || '').replace(/\D/g, '')
  if (phoneDigits) q = q.ilike('phone', `%${phoneDigits.split('').join('%')}%`)
  // 'cliente'/'proveedor' incluyen también a los marcados como 'ambos'.
  // 'empleado' es exacto (no mezcla con ambos). Los empleados viven en Personal:
  // por defecto NUNCA se listan salvo kind='empleado' (o includeEmpleados explícito).
  if (kind && kind !== 'all') {
    if (kind === 'empleado') q = q.eq('kind', 'empleado')
    else q = q.or(`kind.eq.${kind},kind.eq.ambos`)
  } else if (!includeEmpleados) {
    q = q.neq('kind', 'empleado')
  }

  const from = (page - 1) * pageSize
  const to = from + pageSize - 1
  q = q.range(from, to)

  const { data, count, error } = await q
  if (error) throw error
  return { data: data || [], count: count || 0 }
}

export async function createContact(payload, userId, businessId) {
  if (!userId) throw new Error('No se pudo identificar tu cuenta. Vuelve a iniciar sesión.')

  return withCrud({ action: 'create', table: 'contacts' }, async () => {
    const effectiveUserId = getEffectiveUserId(userId, businessId)
    const { client_uuid, ...rest } = payload || {}
    const row = {
      ...rest,
      user_id: effectiveUserId,
      client_uuid: client_uuid || null,
    }
    // En altas, sin dato no hace falta enviar la columna (evita tocar BD sin migrar).
    for (const c of OPTIONAL_COLUMNS) if (row[c] == null || row[c] === '') delete row[c]
    const insertRow = (r) => supabase.from('contacts').insert(r).select().single()
    let { data, error } = await insertRow(row)
    if (isMissingOptionalColumn(error)) {
      const retry = await insertRow(withoutOptionalColumns(row))
      data = retry.data
      error = retry.error
    }
    // Idempotencia outbox: mismo client_uuid → devolver existente.
    if (error) {
      if (error.code === '23505' && client_uuid) {
        const { data: existing, error: fetchErr } = await supabase
          .from('contacts')
          .select('*')
          .eq('user_id', effectiveUserId)
          .eq('client_uuid', client_uuid)
          .maybeSingle()
        if (fetchErr) throw fetchErr
        if (existing) return { ...existing, idempotent: true }
      }
      throw error
    }
    // S4: auditoría (incl. antes/después) vía trigger de BD audit_row_change.
    return data
  })
}

export async function updateContact(id, payload, userId, businessId) {
  if (!userId) throw new Error('No se pudo identificar tu cuenta. Vuelve a iniciar sesión.')

  return withCrud({ action: 'update', table: 'contacts' }, async () => {
    const effectiveUserId = getEffectiveUserId(userId, businessId)
    const run = (fields) => supabase
      .from('contacts')
      .update({ ...fields, updated_at: new Date().toISOString() })
      .eq('id', id)
      .eq('user_id', effectiveUserId)
      .select()
      .single()
    let { data, error } = await run(payload || {})
    if (isMissingOptionalColumn(error)) {
      const retry = await run(withoutOptionalColumns(payload || {}))
      data = retry.data
      error = retry.error
    }
    if (error) throw error
    // S4: auditoría (incl. antes/después) vía trigger de BD audit_row_change.
    return data
  })
}

// Baja lógica (soft-delete): en vez de DELETE físico, marca is_active=false.
// Así no se huérfana el historial (transactions.contact_id quedaría en NULL) y el
// contacto deja de aparecer en los listados (listContacts filtra is_active=true).
export async function deleteContact(id, userId, businessId) {
  if (!userId) throw new Error('No se pudo identificar tu cuenta. Vuelve a iniciar sesión.')

  return withCrud({ action: 'delete', table: 'contacts' }, async () => {
    const effectiveUserId = getEffectiveUserId(userId, businessId)
    const { data, error } = await supabase
      .from('contacts')
      .update({ is_active: false, updated_at: new Date().toISOString() })
      .eq('id', id)
      .eq('user_id', effectiveUserId)
      .select()
      .single()
    if (error) throw error
    // S4: la baja lógica (is_active true->false) la audita el trigger de BD.
    return data
  })
}
