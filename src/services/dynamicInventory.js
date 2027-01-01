import { supabase } from '@/config/supabase'
import { withCrud } from '@/services/notifyWrap'
import { logAction } from '@/services/auditLogger'
import { getEffectiveUserId } from '@/services/team'
import { fetchAllRows } from '@/services/fetchAllRows'

export async function listAreas(userUuid, { page, pageSize } = {}) {
  if (!userUuid) throw new Error('No se pudo identificar tu cuenta. Vuelve a iniciar sesión.')
  const effectiveUserId = getEffectiveUserId(userUuid)
  let q = supabase
    .from('inventory_areas')
    .select('*', { count: 'exact' })
    .eq('user_id', effectiveUserId)
    .order('created_at', { ascending: false })

  if (page && pageSize) {
    const from = (page - 1) * pageSize
    const to = from + pageSize - 1
    q = q.range(from, to)
  }

  const { data, error, count } = await q
  if (error) throw error

  if (page && pageSize) {
    return { data, count }
  }

  return data
}

export async function createArea({ name, icon, slug, prefix, domain_type, template_id, client_uuid }, userUuid, businessId) {
  if (!userUuid) throw new Error('No se pudo identificar tu cuenta. Vuelve a iniciar sesión.')
  const effectiveUserId = getEffectiveUserId(userUuid, businessId)
  // Slug vacío → null para que la BD genere uno único (evita 409 por '' repetido).
  const cleanSlug = String(slug || '').trim() || null
  const clientUuid = client_uuid || null

  // Idempotencia outbox: mismo client_uuid → devolver área existente (sin reaplicar plantilla).
  if (clientUuid) {
    const { data: existing, error: exErr } = await supabase
      .from('inventory_areas')
      .select('*')
      .eq('user_id', effectiveUserId)
      .eq('client_uuid', clientUuid)
      .maybeSingle()
    if (exErr) throw exErr
    if (existing) return { ...existing, idempotent: true }
  }

  const payload = {
    name,
    icon,
    slug: cleanSlug,
    user_id: effectiveUserId,
    domain_type: domain_type || 'custom',
    template_id: template_id || null,
    client_uuid: clientUuid,
  }
  const { data: area, error } = await supabase
    .from('inventory_areas')
    .insert(payload)
    .select()
    .single()
  if (error) {
    if (error.code === '23505' && clientUuid) {
      const { data: again } = await supabase
        .from('inventory_areas')
        .select('*')
        .eq('user_id', effectiveUserId)
        .eq('client_uuid', clientUuid)
        .maybeSingle()
      if (again) return { ...again, idempotent: true }
    }
    throw error
  }
  // Create prefix mapping
  if (prefix) {
    const pref = String(prefix).toUpperCase().slice(0, 4)
    const { error: perr } = await supabase
      .from('inventory_area_prefixes')
      .insert({ user_id: effectiveUserId, area_id: area.id, prefix: pref })
    if (perr) throw perr
  }
  if (template_id && template_id !== 'custom_blank') {
    try {
      await applyInventoryTemplate(area.id, template_id)
    } catch (tplErr) {
      // Área ya creada; el usuario puede armar campos a mano.
      console.warn('apply_inventory_template failed', tplErr)
    }
  }
  await logAction({
    action: 'Crear',
    resource: `Área: ${area.name}`,
    details: { ...area, user_id: undefined }, // sin user_id (UUID) en auditoría
    area: 'Inventario'
  })
  return area
}

export async function applyInventoryTemplate(areaId, templateId) {
  const { data, error } = await supabase.rpc('apply_inventory_template', {
    p_area_id: Number(areaId),
    p_template_id: templateId
  })
  if (error) throw error
  return data
}

export async function adjustInventoryItemQty(itemId, qtyDelta, reason) {
  const { data, error } = await supabase.rpc('adjust_inventory_item_qty', {
    p_item_id: Number(itemId),
    p_qty_delta: Number(qtyDelta),
    p_reason: reason
  })
  if (error) throw error
  return data
}

export async function countInventoryItem(itemId, countedQty, reason) {
  const { data, error } = await supabase.rpc('count_inventory_item', {
    p_item_id: Number(itemId),
    p_counted_qty: Number(countedQty),
    p_reason: reason || 'Conteo físico'
  })
  if (error) throw error
  return data
}

export async function listItemMovements(itemId, userUuid, businessId) {
  if (!userUuid) throw new Error('No se pudo identificar tu cuenta. Vuelve a iniciar sesión.')
  const effectiveUserId = getEffectiveUserId(userUuid, businessId)
  const { data, error } = await supabase
    .from('inventory_item_movements')
    .select('*')
    .eq('user_id', effectiveUserId)
    .eq('item_id', itemId)
    .order('created_at', { ascending: false })
    .limit(50)
  if (error) throw error
  return data || []
}

export async function listAssetEvents(itemId, userUuid, businessId) {
  if (!userUuid) throw new Error('No se pudo identificar tu cuenta. Vuelve a iniciar sesión.')
  const effectiveUserId = getEffectiveUserId(userUuid, businessId)
  const { data, error } = await supabase
    .from('inventory_asset_events')
    .select('*')
    .eq('user_id', effectiveUserId)
    .eq('item_id', itemId)
    .order('created_at', { ascending: false })
    .limit(50)
  if (error) throw error
  return data || []
}

export async function recordAssetEvent({
  itemId,
  eventType,
  toLocation,
  toCustodian,
  conditionIn,
  conditionOut,
  notes,
  attachmentUrl,
  requireOwnerForDispose = true
}) {
  const { data, error } = await supabase.rpc('record_inventory_asset_event', {
    p_item_id: Number(itemId),
    p_event_type: eventType,
    p_to_location: toLocation || null,
    p_to_custodian: toCustodian || null,
    p_condition_in: conditionIn || null,
    p_condition_out: conditionOut || null,
    p_notes: notes || null,
    p_attachment_url: attachmentUrl || null,
    p_require_owner_for_dispose: requireOwnerForDispose !== false
  })
  if (error) throw error
  return data
}

export async function updateArea(id, { name, icon, slug, prefix }, userUuid, businessId) {
  if (!userUuid) throw new Error('No se pudo identificar tu cuenta. Vuelve a iniciar sesión.')
  const effectiveUserId = getEffectiveUserId(userUuid, businessId)

  // Update area basic info
  const { data, error } = await supabase
    .from('inventory_areas')
    .update({ name, icon, slug })
    .eq('id', id)
    .eq('user_id', effectiveUserId)
    .select()
    .single()
  if (error) throw error

  // Update prefix if provided
  if (prefix) {
    const pref = String(prefix).toUpperCase().slice(0, 4)
    // We use upsert to handle both insert (if not existed) and update
    // Note: This might fail if prefix is already taken by another area due to global unique constraint
    const { error: perr } = await supabase
      .from('inventory_area_prefixes')
      .upsert({
        user_id: effectiveUserId,
        area_id: id,
        prefix: pref
      }, {
        onConflict: 'user_id, area_id',
        ignoreDuplicates: false
      })

    if (perr) throw perr
  }

  await logAction({
    action: 'Actualizar',
    resource: `Área: ${data.name}`,
    details: { ...data, user_id: undefined }, // sin user_id (UUID) en auditoría
    area: 'Inventario'
  })

  return data
}

export async function getAreaPrefix(areaId, userUuid, businessId) {
  if (!userUuid) throw new Error('No se pudo identificar tu cuenta. Vuelve a iniciar sesión.')
  const effectiveUserId = getEffectiveUserId(userUuid, businessId)
  const { data, error } = await supabase
    .from('inventory_area_prefixes')
    .select('prefix')
    .eq('area_id', areaId)
    .eq('user_id', effectiveUserId)
    .maybeSingle() // Use maybeSingle to avoid error if no row exists

  if (error) throw error
  return data?.prefix || ''
}

export async function deleteArea(id, userUuid, businessId) {
  if (!userUuid) throw new Error('No se pudo identificar tu cuenta. Vuelve a iniciar sesión.')
  const effectiveUserId = getEffectiveUserId(userUuid, businessId)
  const { error } = await supabase
    .from('inventory_areas')
    .delete()
    .eq('id', id)
    .eq('user_id', effectiveUserId)
  if (error) throw error
  await logAction({
    action: 'Eliminar',
    resource: `Área ID: ${id}`,
    details: { id },
    area: 'Inventario'
  })
  return true
}

export async function listFields(areaId, userUuid, businessId) {
  if (!userUuid) throw new Error('No se pudo identificar tu cuenta. Vuelve a iniciar sesión.')
  const effectiveUserId = getEffectiveUserId(userUuid, businessId)
  const { data, error } = await supabase
    .from('inventory_area_fields')
    .select('*')
    .eq('area_id', areaId)
    .eq('user_id', effectiveUserId)
    .order('order', { ascending: true })
  if (error) throw error
  return data
}

export async function addField(areaId, field, userUuid, businessId) {
  if (!userUuid) throw new Error('No se pudo identificar tu cuenta. Vuelve a iniciar sesión.')
  const effectiveUserId = getEffectiveUserId(userUuid, businessId)
  const payload = { ...field, area_id: areaId, user_id: effectiveUserId }
  const { data, error } = await supabase
    .from('inventory_area_fields')
    .insert(payload)
    .select()
    .single()
  if (error) throw error
  return data
}

export async function updateField(fieldId, field, userUuid, businessId) {
  if (!userUuid) throw new Error('No se pudo identificar tu cuenta. Vuelve a iniciar sesión.')
  const effectiveUserId = getEffectiveUserId(userUuid, businessId)
  const { data, error } = await supabase
    .from('inventory_area_fields')
    .update(field)
    .eq('id', fieldId)
    .eq('user_id', effectiveUserId)
    .select()
    .single()
  if (error) throw error
  return data
}

export async function deleteField(fieldId, userUuid, businessId) {
  if (!userUuid) throw new Error('No se pudo identificar tu cuenta. Vuelve a iniciar sesión.')
  const effectiveUserId = getEffectiveUserId(userUuid, businessId)
  const { error } = await supabase
    .from('inventory_area_fields')
    .delete()
    .eq('id', fieldId)
    .eq('user_id', effectiveUserId)
  if (error) throw error
  return true
}

// P1.9: renombrar un campo sin huérfanos. La RPC renombra name+label y re-indexa la clave en los
// values de todos los ítems del área, en una transacción (valida inventory.edit + propiedad server-side).
export async function renameInventoryField(fieldId, newName) {
  if (!fieldId) throw new Error('Falta indicar el campo.')
  const { data, error } = await supabase
    .rpc('rename_inventory_field', { p_field_id: fieldId, p_new_name: newName })
  if (error) throw error
  return data
}

export async function listItems(areaId, { page = 1, pageSize = 10, startDate = null, endDate = null } = {}, userUuid) {
  if (!userUuid) throw new Error('No se pudo identificar tu cuenta. Vuelve a iniciar sesión.')
  let q = supabase
    .from('inventory_items')
    .select('*', { count: 'exact' })
    .eq('area_id', areaId)
    .eq('user_id', userUuid)
    .order('created_at', { ascending: false })

  if (startDate) {
    q = q.gte('created_at', startDate)
  }
  if (endDate) {
    q = q.lte('created_at', endDate)
  }

  const from = (page - 1) * pageSize
  const to = from + pageSize - 1
  q = q.range(from, to)

  const { data, count, error } = await q
  if (error) throw error
  return { data, count }
}

export async function getItem(itemId, userUuid, businessId) {
  if (!userUuid) throw new Error('No se pudo identificar tu cuenta. Vuelve a iniciar sesión.')
  const effectiveUserId = getEffectiveUserId(userUuid, businessId)
  const { data, error } = await supabase
    .from('inventory_items')
    .select('*')
    .eq('id', itemId)
    .eq('user_id', effectiveUserId)
    .single()
  if (error) throw error
  return data
}

export async function createItem(areaId, values, userUuid, clientUuid = null) {
  if (!userUuid) throw new Error('No se pudo identificar tu cuenta. Vuelve a iniciar sesión.')
  return await withCrud({ action: 'create', table: 'inventory_items' }, async () => {
    // SKU + INSERT atómico en una sola transacción server-side (RPC create_inventory_item):
    // si el INSERT falla, la secuencia del SKU hace rollback -> sin huecos de SKU (P1.8).
    // La RPC valida el permiso inventory.create y que el item pertenece al negocio del llamante.
    // p_client_uuid: idempotencia outbox (C2c) — reintento con el mismo uuid no duplica.
    const { data, error } = await supabase
      .rpc('create_inventory_item', {
        p_user: userUuid,
        p_area: areaId,
        p_values: values,
        p_client_uuid: clientUuid || null,
      })
    if (error) {
      if (error.code === '23505' && clientUuid) {
        const { data: existing, error: fetchErr } = await supabase
          .from('inventory_items')
          .select('*')
          .eq('user_id', userUuid)
          .eq('client_uuid', clientUuid)
          .maybeSingle()
        if (fetchErr) throw fetchErr
        if (existing) return { ...existing, idempotent: true }
      }
      throw error
    }
    await logAction({
      action: 'Crear',
      resource: `Item Inventario: ${data?.sku}`,
      details: { ...data, user_id: undefined }, // sin user_id (UUID) en auditoría
      area: 'Inventario'
    })
    return data
  })
}

export async function updateItem(itemId, values, userUuid) {
  if (!userUuid) throw new Error('No se pudo identificar tu cuenta. Vuelve a iniciar sesión.')
  return await withCrud({ action: 'update', table: 'inventory_items' }, async () => {
    const { data, error } = await supabase
      .from('inventory_items')
      .update({ values, updated_at: new Date().toISOString() })
      .eq('id', itemId)
      .eq('user_id', userUuid)
      .select()
      .single()
    if (error) throw error
    await logAction({
      action: 'Actualizar',
      resource: `Item Inventario: ${data.sku}`,
      details: { ...data, user_id: undefined }, // sin user_id (UUID) en auditoría
      area: 'Inventario'
    })
    return data
  })
}

export async function deleteItem(itemId, userUuid) {
  if (!userUuid) throw new Error('No se pudo identificar tu cuenta. Vuelve a iniciar sesión.')
  return await withCrud({ action: 'delete', table: 'inventory_items' }, async () => {
    const { error } = await supabase
      .from('inventory_items')
      .delete()
      .eq('id', itemId)
      .eq('user_id', userUuid)
    if (error) throw error
    await logAction({
      action: 'Eliminar',
      resource: `Item Inventario ID: ${itemId}`,
      details: { itemId },
      area: 'Inventario'
    })
    return true
  })
}

export async function getArea(areaId, userUuid, businessId) {
  if (!userUuid) throw new Error('No se pudo identificar tu cuenta. Vuelve a iniciar sesión.')
  const effectiveUserId = getEffectiveUserId(userUuid, businessId)
  const { data, error } = await supabase
    .from('inventory_areas')
    .select('*')
    .eq('id', areaId)
    .eq('user_id', effectiveUserId)
    .single()
  if (error) throw error
  return data
}

/** Validación pura (offline-ready): usa campos ya cargados en caché. */
export function validateInventoryValues(values, fields = []) {
  const missing = fields.filter(f => f.required && (values[f.name] === undefined || values[f.name] === null || values[f.name] === ''))

  const invalidNumbers = fields
    .filter(f => f.type === 'number' || f.type === 'quantity_uom' || f.type === 'currency')
    .filter(f => {
      const v = values[f.name]
      if (v === undefined || v === null || v === '') return false
      const n = Number(v)
      if (!Number.isFinite(n) || n < 0) return true
      if ((f.type === 'number' || f.type === 'quantity_uom') && f.semantic === 'quantity' && n < 1) return true
      if ((f.type === 'number' || f.type === 'quantity_uom') && !f.semantic && n < 1) return true
      return false
    })

  if (missing.length > 0 || invalidNumbers.length > 0) {
    return {
      ok: false,
      missing: missing.map(m => m.name),
      invalidNumbers: invalidNumbers.map(f => f.name)
    }
  }

  return { ok: true, missing: [], invalidNumbers: [] }
}

export async function validateValuesAgainstFields(values, areaId, userUuid) {
  const fields = await listFields(areaId, userUuid)
  return validateInventoryValues(values, fields)
}

export async function getInventoryAreas(businessId) {
  return listAreas(businessId)
}

export async function getInventoryItems(businessId, areaId, options = {}) {
  if (!areaId || areaId === 'all') {
    const { data, error } = await supabase
      .from('inventory_items')
      .select('*')
      .eq('user_id', businessId)
      .order('created_at', { ascending: false })
      .limit(500)
    if (error) throw error
    return data || []
  }

  const res = await listItems(areaId, options, businessId)
  return res?.data || []
}

export async function createInventoryItem(payload, userId, businessId) {
  const effectiveUserId = getEffectiveUserId(userId, businessId)
  const areaId = payload.area_id
  const values = payload.values || {}
  return createItem(areaId, values, effectiveUserId, payload.client_uuid || null)
}

export async function updateInventoryItem(itemId, payload, userId, businessId) {
  const effectiveUserId = getEffectiveUserId(userId, businessId)
  const values = payload.values || {}
  return updateItem(itemId, values, effectiveUserId)
}

export async function deleteInventoryItem(itemId, userId, businessId) {
  const effectiveUserId = getEffectiveUserId(userId, businessId)
  return deleteItem(itemId, effectiveUserId)
}

export async function exportInventoryData(businessId) {
  const data = await fetchAllRows(() => supabase
    .from('inventory_items')
    .select('*')
    .eq('user_id', businessId))
  data.sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0))

  // Carga diferida: la librería de exportación (~1.5MB) no entra en el arranque.
  const { exportToExcel } = await import('@/utils/exportUtils')
  exportToExcel('Inventario', data, `inventario_${new Date().toISOString().slice(0, 10)}`)
}
