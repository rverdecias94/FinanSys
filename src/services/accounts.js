import { supabase } from '@/config/supabase'
import { withCrud } from '@/services/notifyWrap'
import { getEffectiveUserId } from '@/services/team'
import { logAction } from '@/services/auditLogger'
import { balanceForAccount, defaultCashAccountName, normalizeBoxGroup } from '@/utils/accountBalances'

export { balanceForAccount, defaultCashAccountName }

/** Rastro en Actividad (audit_logs) de cambios en las cajas. Nunca rompe la operación. */
async function logAccountAction(action, details) {
  try {
    await logAction({ action, resource: 'Caja', area: 'Configuración', details })
  } catch {
    /* auditoría opcional */
  }
}

let boxGroupSupported = null

/**
 * ¿Existe `accounts.box_group` (migración 20270101)? Se sondea una vez; si el sondeo falla por red
 * (ni «columna inexistente»), devuelve false sin cachear: la UI se queda como antes.
 */
export async function supportsBoxGroup() {
  if (boxGroupSupported !== null) return boxGroupSupported
  try {
    const { error } = await supabase.from('accounts').select('box_group').limit(1)
    if (!error) return (boxGroupSupported = true)
    if (error.code === '42703' || /box_group/i.test(error.message || '')) return (boxGroupSupported = false)
  } catch {
    /* sin red: no se cachea */
  }
  return false
}

export async function listAccounts({ userId, businessId, activeOnly = true } = {}) {
  const effectiveUserId = getEffectiveUserId(userId, businessId)
  let q = supabase
    .from('accounts')
    .select('*')
    .eq('user_id', effectiveUserId)
    .order('currency_code', { ascending: true })
    .order('name', { ascending: true })
  if (activeOnly) q = q.eq('is_active', true)
  const { data, error } = await q
  if (error) throw error
  return data || []
}

/** Saldos por cuenta: opening + paid cobrado de transacciones con ese account_id. */
export async function listAccountBalances({ userId, businessId } = {}) {
  const effectiveUserId = getEffectiveUserId(userId, businessId)
  const accounts = await listAccounts({ userId, businessId, activeOnly: true })
  if (!accounts.length) return []

  const ids = accounts.map((a) => a.id)
  const { data: txs, error } = await supabase
    .from('transactions')
    .select('id, account_id, type, paid_amount')
    .eq('user_id', effectiveUserId)
    .in('account_id', ids)
  if (error) throw error

  return accounts.map((account) => ({
    ...account,
    balance: balanceForAccount(account, txs || []),
  }))
}

export async function createAccount(payload, userId, businessId, { silent = false } = {}) {
  const effectiveUserId = getEffectiveUserId(userId, businessId)
  const name = String(payload.name || '').trim()
  const currency_code = String(payload.currency_code || '').toUpperCase()
  if (!name) throw new Error('El nombre de la cuenta es obligatorio')
  if (!currency_code) throw new Error('La moneda es obligatoria')
  const box_group = normalizeBoxGroup(payload.box_group)

  const run = silent ? (_meta, fn) => fn() : withCrud
  const created = await run({ action: 'create', table: 'accounts' }, async () => {
    const { data, error } = await supabase
      .from('accounts')
      .insert({
        user_id: effectiveUserId,
        name,
        type: payload.type === 'bank' ? 'bank' : 'cash',
        currency_code,
        opening_balance: Number(payload.opening_balance) || 0,
        is_active: payload.is_active !== false,
        // Solo se envía si hay grupo: sin la migración la columna no existe y el INSERT fallaría.
        ...(box_group ? { box_group } : {}),
      })
      .select()
      .single()
    if (error) throw error
    return data
  })
  await logAccountAction('Crear', { id: created?.id, name, type: created?.type, currency_code })
  return created
}

export async function updateAccount(id, payload, userId, businessId) {
  const effectiveUserId = getEffectiveUserId(userId, businessId)
  const patch = { updated_at: new Date().toISOString() }
  if (payload.name != null) patch.name = String(payload.name).trim()
  if (payload.type != null) patch.type = payload.type === 'bank' ? 'bank' : 'cash'
  if (payload.opening_balance != null) patch.opening_balance = Number(payload.opening_balance) || 0
  if (payload.is_active != null) patch.is_active = Boolean(payload.is_active)
  // undefined = no tocar; null/'' = sacar de su caja. Solo debe enviarse si la columna existe.
  if (payload.box_group !== undefined) patch.box_group = normalizeBoxGroup(payload.box_group)

  const { data: before } = await supabase
    .from('accounts').select('name, is_active, currency_code')
    .eq('id', id).eq('user_id', effectiveUserId).maybeSingle()

  const updated = await withCrud({ action: 'update', table: 'accounts' }, async () => {
    const { data, error } = await supabase
      .from('accounts')
      .update(patch)
      .eq('id', id)
      .eq('user_id', effectiveUserId)
      .select()
      .single()
    if (error) throw error
    return data
  })
  const change = {}
  if (before && updated && before.name !== updated.name) change.name = { de: before.name, a: updated.name }
  if (before && updated && before.is_active !== updated.is_active) change.is_active = { de: before.is_active, a: updated.is_active }
  if (Object.keys(change).length) {
    await logAccountAction(
      change.is_active && !change.name ? (updated.is_active ? 'Activar' : 'Desactivar') : 'Actualizar',
      { id, name: updated.name, currency_code: updated.currency_code, cambios: change },
    )
  }
  return updated
}

export async function setAccountActive(id, isActive, userId, businessId) {
  return updateAccount(id, { is_active: isActive }, userId, businessId)
}

/**
 * Asistente de cajas: crea las cuentas del plan (ver planAccountsWizard). Una caja que ya existe
 * (23505) se cuenta como omitida; cualquier otro error corta y se propaga.
 */
export async function createAccountsFromPlan(toCreate = [], userId, businessId) {
  let created = 0
  let skipped = 0
  for (const item of toCreate) {
    try {
      await createAccount(item, userId, businessId, { silent: true })
      created += 1
    } catch (err) {
      if (err?.code === '23505') skipped += 1
      else throw err
    }
  }
  return { created, skipped }
}

/** Cuenta Efectivo activa para una moneda (o la primera activa de esa moneda). */
export function pickDefaultAccount(accounts, currencyCode) {
  const code = String(currencyCode || '').toUpperCase()
  const forCur = (accounts || []).filter(
    (a) => a.is_active !== false && String(a.currency_code).toUpperCase() === code,
  )
  if (!forCur.length) return null
  const named = forCur.find((a) => a.name === defaultCashAccountName(code))
  return named || forCur[0]
}

// ─── Transferencias internas ──────────────────────────────────────────────

export async function listAccountTransfers({ userId, businessId } = {}) {
  const effectiveUserId = getEffectiveUserId(userId, businessId)
  const { data, error } = await supabase
    .from('account_transfers')
    .select('*')
    .eq('user_id', effectiveUserId)
    .order('date', { ascending: false })
    .order('id', { ascending: false })
    .limit(100)
  if (error) throw error
  return data || []
}

export async function createAccountTransfer({
  fromAccountId, toAccountId, amount, date, note, clientUuid,
} = {}) {
  const { data, error } = await supabase.rpc('create_account_transfer', {
    p_from_account_id: Number(fromAccountId),
    p_to_account_id: Number(toAccountId),
    p_amount: Number(amount),
    p_date: date || null,
    p_note: note || null,
    p_client_uuid: clientUuid || null,
  })
  if (error) throw error
  return data
}

export async function voidAccountTransfer(transferId) {
  const { data, error } = await supabase.rpc('void_account_transfer', {
    p_transfer_id: Number(transferId),
  })
  if (error) throw error
  return data
}

/** Saldos por cuenta incluyendo transferencias internas. */
export async function listAccountBalancesWithTransfers({ userId, businessId } = {}) {
  const effectiveUserId = getEffectiveUserId(userId, businessId)
  const [accounts, txsRes, trRes] = await Promise.all([
    listAccounts({ userId, businessId, activeOnly: true }),
    supabase
      .from('transactions')
      .select('id, account_id, type, paid_amount')
      .eq('user_id', effectiveUserId),
    supabase
      .from('account_transfers')
      .select('id, from_account_id, to_account_id, amount, status')
      .eq('user_id', effectiveUserId),
  ])
  if (txsRes.error) throw txsRes.error
  if (trRes.error) throw trRes.error

  return accounts.map((account) => ({
    ...account,
    balance: balanceForAccount(account, txsRes.data || [], trRes.data || []),
  }))
}
/**
 * Elimina una caja SOLO si nunca se usó (sin movimientos, transferencias ni repeticiones) y no
 * está elegida en los ajustes de la tienda. Si tiene historial, el mensaje sugiere desactivarla.
 */
export async function deleteAccount(id, userId, businessId) {
  const effectiveUserId = getEffectiveUserId(userId, businessId)
  const used = async (table, column) => {
    const { count, error } = await supabase
      .from(table).select('id', { count: 'exact', head: true }).eq(column, id)
    if (error) throw error
    return (count || 0) > 0
  }
  const checks = await Promise.all([
    used('transactions', 'account_id'),
    used('account_transfers', 'from_account_id'),
    used('account_transfers', 'to_account_id'),
    used('recurring_transactions', 'account_id'),
  ])
  if (checks.some(Boolean)) {
    throw new Error('Esta caja ya tiene movimientos. Desactívala en lugar de eliminarla para conservar el historial.')
  }

  // channel_accounts (F2) puede no existir aún en la BD: si falla, se lee sin esa columna.
  let { data: s, error: cfgErr } = await supabase
    .from('business_settings')
    .select('store_income_accounts, store_transfer_accounts, channel_accounts')
    .eq('user_id', effectiveUserId)
    .maybeSingle()
  if (cfgErr) {
    const legacy = await supabase
      .from('business_settings')
      .select('store_income_accounts, store_transfer_accounts')
      .eq('user_id', effectiveUserId)
      .maybeSingle()
    s = legacy.data
  }
  const channelPicked = Object.values(s?.channel_accounts || {})
    .flatMap((byKind) => Object.values(byKind || {}))
    .flatMap((byCurrency) => Object.values(byCurrency || {}))
  const picked = [
    ...Object.values(s?.store_income_accounts || {}),
    ...Object.values(s?.store_transfer_accounts || {}),
    ...channelPicked,
  ]
  if (picked.some((v) => Number(v) === Number(id))) {
    throw new Error('Esta caja está elegida en los ajustes de la tienda. Cámbiala allí antes de eliminarla.')
  }

  // Datos de la caja para dejar rastro en la auditoría (la fila desaparece al borrarla).
  const { data: before } = await supabase
    .from('accounts').select('name, type, currency_code')
    .eq('id', id).eq('user_id', effectiveUserId).maybeSingle()

  const result = await withCrud({ action: 'delete', table: 'accounts' }, async () => {
    const { error } = await supabase.from('accounts').delete().eq('id', id).eq('user_id', effectiveUserId)
    if (error) throw error
    return true
  })
  await logAccountAction('Eliminar', { id, ...before })
  return result
}
