import { supabase } from '@/config/supabase'
import { getEffectiveUserId } from '@/services/team'

/**
 * Qué datos del negocio dependen de una moneda (para avisar antes de desactivarla).
 * Solo lectura (conteos). Una consulta que falle cuenta como 0 y no bloquea el aviso.
 */
async function countRows(build) {
  try {
    const { count, error } = await build()
    if (error) return 0
    return count || 0
  } catch {
    return 0
  }
}

export async function getCurrencyDeactivationImpact(currencyCode, userId, businessId) {
  const code = String(currencyCode || '').toUpperCase()
  const uid = getEffectiveUserId(userId, businessId)
  const head = { count: 'exact', head: true }

  const [accounts, transactions, openTransactions, products, recurring] = await Promise.all([
    countRows(() =>
      supabase.from('accounts').select('id', head)
        .eq('user_id', uid).eq('currency_code', code).eq('is_active', true)),
    countRows(() =>
      supabase.from('transactions').select('id', head).eq('user_id', uid).eq('currency', code)),
    countRows(() =>
      supabase.from('transactions').select('id', head)
        .eq('user_id', uid).eq('currency', code).in('status', ['pending', 'partial'])),
    countRows(() =>
      supabase.from('products').select('id', head).eq('user_id', uid).eq('currency', code)),
    countRows(() =>
      supabase.from('recurring_transactions').select('id', head)
        .eq('user_id', uid).eq('currency', code).eq('is_active', true)),
  ])

  let storeBoxes = 0
  try {
    const { data } = await supabase
      .from('business_settings')
      .select('store_income_accounts, store_transfer_accounts, channel_accounts')
      .eq('user_id', uid)
      .maybeSingle()
    if (data) {
      if (data.store_income_accounts?.[code]) storeBoxes += 1
      if (data.store_transfer_accounts?.[code]) storeBoxes += 1
      for (const channel of Object.values(data.channel_accounts || {})) {
        for (const byCurrency of Object.values(channel || {})) {
          if (byCurrency?.[code]) storeBoxes += 1
        }
      }
    }
  } catch {
    // sin permiso o columna inexistente: no se cuenta
  }

  return { code, accounts, transactions, openTransactions, products, recurring, storeBoxes }
}

/** Frases legibles del impacto (solo lo que aplica). */
export function describeCurrencyImpact(impact) {
  if (!impact) return []
  const lines = []
  const n = (v, one, many) => `${v} ${v === 1 ? one : many}`
  if (impact.openTransactions > 0) {
    lines.push({
      level: 'high',
      text: `${n(impact.openTransactions, 'cobro o pago pendiente', 'cobros o pagos pendientes')} en ${impact.code}: no se borran, pero quedan en una moneda que ya no usas. Salda o revisa estos movimientos antes.`,
    })
  }
  if (impact.recurring > 0) {
    lines.push({
      level: 'high',
      text: `${n(impact.recurring, 'pago recurrente activo', 'pagos recurrentes activos')} en ${impact.code}: seguirán generándose en una moneda desactivada. Cámbialos a otra moneda antes.`,
    })
  }
  if (impact.accounts > 0) {
    lines.push({
      level: 'high',
      text: `${n(impact.accounts, 'caja activa', 'cajas activas')} en ${impact.code}: no podrás elegirlas al registrar movimientos nuevos.`,
    })
  }
  if (impact.storeBoxes > 0) {
    lines.push({
      level: 'high',
      text: `La tienda web o el Mostrador cobran en ${impact.code} (${impact.storeBoxes} ${impact.storeBoxes === 1 ? 'caja asignada' : 'cajas asignadas'}). Revisa esos ajustes.`,
    })
  }
  if (impact.products > 0) {
    lines.push({
      level: 'medium',
      text: `${n(impact.products, 'producto tiene', 'productos tienen')} su precio en ${impact.code}: revisa su precio, porque ya no tendrás esa moneda para vender.`,
    })
  }
  if (impact.transactions > 0) {
    lines.push({
      level: 'low',
      text: `${n(impact.transactions, 'movimiento histórico', 'movimientos históricos')} en ${impact.code}: no se borran ni se modifican; es historial que se conserva.`,
    })
  }
  return lines
}
