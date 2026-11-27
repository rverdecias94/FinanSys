import { supabase } from '@/config/supabase'
import { withCrud } from '@/services/notifyWrap'
import { getEffectiveUserId } from '@/services/team'
import { balanceForAccount, defaultCashAccountName } from '@/utils/accountBalances'

export { balanceForAccount, defaultCashAccountName }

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

export async function createAccount(payload, userId, businessId) {
  const effectiveUserId = getEffectiveUserId(userId, businessId)
  const name = String(payload.name || '').trim()
  const currency_code = String(payload.currency_code || '').toUpperCase()
  if (!name) throw new Error('El nombre de la cuenta es obligatorio')
  if (!currency_code) throw new Error('La moneda es obligatoria')

  return await withCrud({ action: 'create', table: 'accounts' }, async () => {
    const { data, error } = await supabase
      .from('accounts')
      .insert({
        user_id: effectiveUserId,
        name,
        type: payload.type === 'bank' ? 'bank' : 'cash',
        currency_code,
        opening_balance: Number(payload.opening_balance) || 0,
        is_active: payload.is_active !== false,
      })
      .select()
      .single()
    if (error) throw error
    return data
  })
}

export async function updateAccount(id, payload, userId, businessId) {
  const effectiveUserId = getEffectiveUserId(userId, businessId)
  const patch = { updated_at: new Date().toISOString() }
  if (payload.name != null) patch.name = String(payload.name).trim()
  if (payload.type != null) patch.type = payload.type === 'bank' ? 'bank' : 'cash'
  if (payload.opening_balance != null) patch.opening_balance = Number(payload.opening_balance) || 0
  if (payload.is_active != null) patch.is_active = Boolean(payload.is_active)

  return await withCrud({ action: 'update', table: 'accounts' }, async () => {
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
}

export async function setAccountActive(id, isActive, userId, businessId) {
  return updateAccount(id, { is_active: isActive }, userId, businessId)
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
