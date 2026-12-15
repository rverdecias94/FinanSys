import { supabase } from '@/config/supabase'
import { getEffectiveUserId } from '@/services/team'
import { listRecurringTransactions } from '@/services/recurringTransactions'
import { filterNominaTransactions, sumPaidInRange } from '@/utils/employeePayroll'
import { isNominaCategory } from '@/utils/payrollCategory'
import { monthlySalaryProjection } from '@/utils/salaryProjection'
import { convertToBase, getExchangeRates } from '@/services/exchangeRates'
import { dayStartIso, dayEndIso } from '@/utils/dateBounds'
import { format, startOfMonth, endOfMonth, startOfYear, endOfYear } from 'date-fns'

export async function getEmployeePayrollSummary({ contactId, userId, businessId }) {
  if (!contactId) throw new Error('Falta empleado')
  const effectiveUserId = getEffectiveUserId(userId, businessId)
  const now = new Date()
  const fromMonth = format(startOfMonth(now), 'yyyy-MM-dd')
  const toMonth = format(endOfMonth(now), 'yyyy-MM-dd')
  const fromYear = format(startOfYear(now), 'yyyy-MM-dd')
  const toYear = format(endOfYear(now), 'yyyy-MM-dd')

  const [{ data: contact, error: cErr }, { data: txsRaw, error: tErr }, recurringAll] = await Promise.all([
    supabase.from('contacts').select('*').eq('id', contactId).eq('user_id', effectiveUserId).maybeSingle(),
    supabase
      .from('transactions')
      .select('id, date, amount, currency, category, description, type, contact_id')
      .eq('user_id', effectiveUserId)
      .eq('contact_id', contactId)
      .eq('type', 'expense')
      .gte('date', dayStartIso(fromYear))
      .lte('date', dayEndIso(toYear))
      .order('date', { ascending: false })
      .order('id', { ascending: false })
      .limit(120),
    listRecurringTransactions({ userId, businessId }),
  ])
  if (cErr) throw cErr
  if (tErr) throw tErr
  if (!contact) throw new Error('Empleado no encontrado')

  const nominaTxs = filterNominaTransactions(txsRaw || [], contactId)
  const templates = (recurringAll || []).filter(
    (r) => String(r.contact_id) === String(contactId) && isNominaCategory(r.category, r.notes),
  )

  return {
    contact,
    lastPayments: nominaTxs.slice(0, 8),
    paidMonth: sumPaidInRange(nominaTxs, fromMonth, toMonth, contactId),
    paidYear: sumPaidInRange(nominaTxs, fromYear, toYear, contactId),
    templates,
  }
}

export async function getPayrollMonthSnapshot({ userId, businessId, currency } = {}) {
  const effectiveUserId = getEffectiveUserId(userId, businessId)
  const now = new Date()
  const fromMonth = format(startOfMonth(now), 'yyyy-MM-dd')
  const toMonth = format(endOfMonth(now), 'yyyy-MM-dd')
  const code = currency ? String(currency).toUpperCase() : null

  const [recurring, { data: txs, error }, { count: employeeCount }] = await Promise.all([
    listRecurringTransactions({ userId, businessId }),
    supabase
      .from('transactions')
      .select('amount, currency, category, type')
      .eq('user_id', effectiveUserId)
      .eq('type', 'expense')
      .gte('date', dayStartIso(fromMonth))
      .lte('date', dayEndIso(toMonth)),
    supabase
      .from('contacts')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', effectiveUserId)
      .eq('kind', 'empleado')
      .eq('is_active', true),
  ])
  if (error) throw error

  const nominaRecurring = (recurring || []).filter((r) => r.is_active !== false && isNominaCategory(r.category, r.notes))
  const rates = code ? await getExchangeRates(userId, businessId).catch(() => ({})) : {}
  const asCode = (amount, currency) => {
    const n = Math.abs(Number(amount) || 0)
    if (!code) return n
    const c = String(currency || code).toUpperCase()
    if (c === code) return n
    const converted = convertToBase(n, c, code, rates)
    return converted == null ? 0 : converted
  }
  const projected = monthlySalaryProjection(
    nominaRecurring.map((item) => ({ ...item, amount: asCode(item.amount, item.currency) })),
  )
  const paidRows = (txs || []).filter((t) => isNominaCategory(t.category))
  const paidTotal = paidRows.reduce((acc, t) => acc + asCode(t.amount, t.currency), 0)

  return {
    projected,
    paidTotal,
    currency: code,
    activeTemplates: nominaRecurring.length,
    employeeCount: employeeCount || 0,
  }
}