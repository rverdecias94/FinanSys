import { isNominaCategory } from '@/utils/payrollCategory'

export function sumByCurrency(rows = []) {
  const out = {}
  for (const r of rows) {
    const code = String(r.currency || 'USD').toUpperCase()
    const amt = Math.abs(Number(r.amount) || 0)
    out[code] = (out[code] || 0) + amt
  }
  return out
}

export function filterNominaTransactions(transactions, contactId) {
  return (transactions || []).filter((t) => {
    if (t?.type !== 'expense') return false
    if (contactId != null && String(t.contact_id) !== String(contactId)) return false
    return isNominaCategory(t.category, t.notes)
  })
}

/**
 * ¿El negocio tiene nómina "configurada" o con datos este mes?
 * Basado en el snapshot de getPayrollMonthSnapshot: hay empleados activos,
 * plantillas de nómina activas, una proyección > 0 o algo ya pagado en el mes.
 * Si nada de eso existe, la tarjeta de Nómina del panel se oculta.
 */
export function isPayrollConfigured(snapshot) {
  if (!snapshot) return false
  const employeeCount = Number(snapshot.employeeCount) || 0
  const activeTemplates = Number(snapshot.activeTemplates) || 0
  const projected = Number(snapshot.projected) || 0
  const paidTotal = Number(snapshot.paidTotal) || 0
  return employeeCount > 0 || activeTemplates > 0 || projected > 0 || paidTotal > 0
}

export function sumPaidInRange(transactions, from, to, contactId) {
  const rows = filterNominaTransactions(transactions, contactId).filter((t) => {
    const d = String(t.date || '').slice(0, 10)
    if (from && d < from) return false
    if (to && d > to) return false
    return true
  })
  return sumByCurrency(rows)
}