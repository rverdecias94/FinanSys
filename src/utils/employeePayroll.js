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

export function sumPaidInRange(transactions, from, to, contactId) {
  const rows = filterNominaTransactions(transactions, contactId).filter((t) => {
    const d = String(t.date || '').slice(0, 10)
    if (from && d < from) return false
    if (to && d > to) return false
    return true
  })
  return sumByCurrency(rows)
}