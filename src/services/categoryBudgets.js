import { supabase } from '@/config/supabase'
import { getEffectiveUserId } from '@/services/team'
import { dayStartIso, dayEndIso } from '@/utils/dateBounds'
import { buildCategoryBudgetStatus, getMonthBounds } from '@/utils/categoryBudgets'

export function currentMonthDate(date = new Date()) {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  return `${year}-${month}-01`
}

export async function listCategoryBudgets({ month, userId, businessId } = {}) {
  const effectiveUserId = getEffectiveUserId(userId, businessId)
  let query = supabase
    .from('category_budgets')
    .select('*')
    .eq('user_id', effectiveUserId)
    .order('month', { ascending: false })
    .order('category', { ascending: true })

  if (month) query = query.eq('month', month)
  const { data, error } = await query
  if (error) throw error
  return data || []
}

export async function upsertCategoryBudget({ category, currencyCode, month, amount, isEnabled = true }) {
  const { data, error } = await supabase.rpc('upsert_category_budget', {
    p_category: String(category || '').trim(),
    p_currency_code: String(currencyCode || '').toUpperCase(),
    p_month: month,
    p_amount: Number(amount),
    p_enabled: Boolean(isEnabled),
  })
  if (error) throw error
  return data
}

export async function updateCategoryBudget(id, { category, currencyCode, month, amount, isEnabled = true }) {
  const { data, error } = await supabase.rpc('update_category_budget', {
    p_budget_id: Number(id),
    p_category: String(category || '').trim(),
    p_currency_code: String(currencyCode || '').toUpperCase(),
    p_month: month,
    p_amount: Number(amount),
    p_enabled: Boolean(isEnabled),
  })
  if (error) throw error
  return data
}

export async function deleteCategoryBudget({ category, currencyCode, month }) {
  const { data, error } = await supabase.rpc('delete_category_budget', {
    p_category: String(category || '').trim(),
    p_currency_code: String(currencyCode || '').toUpperCase(),
    p_month: month,
  })
  if (error) throw error
  return data
}

export async function getCategoryBudgetStatus({ month, userId, businessId } = {}) {
  const effectiveUserId = getEffectiveUserId(userId, businessId)
  const monthDate = month || currentMonthDate()
  const budgets = await listCategoryBudgets({ month: monthDate, userId, businessId })
  const activeBudgets = budgets.filter((budget) => budget.is_enabled !== false)
  if (!activeBudgets.length) return []

  const bounds = getMonthBounds(monthDate)
  if (!bounds) return []

  const { data, error } = await supabase
    .from('transactions')
    .select('id, type, category, currency, amount, paid_amount, status, date')
    .eq('user_id', effectiveUserId)
    .eq('type', 'expense')
    .neq('status', 'void')
    .gte('date', dayStartIso(bounds.start))
    .lte('date', dayEndIso(bounds.end))

  if (error) throw error
  return buildCategoryBudgetStatus(activeBudgets, data || [])
}
