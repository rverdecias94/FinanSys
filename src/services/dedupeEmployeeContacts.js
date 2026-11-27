import { supabase } from '@/config/supabase'
import { getEffectiveUserId } from '@/services/team'

function normalizeName(name) {
  return String(name || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
}

function profileScore(profile) {
  if (!profile || typeof profile !== 'object') return 0
  let s = 0
  if (profile.document_id) s += 12
  if (profile.job_title) s += 4
  if (profile.department) s += 2
  if (profile.hire_date) s += 2
  if (Number(profile.base_salary) > 0) s += 6
  if (profile.bank_account) s += 2
  return s
}

function pickKeeper(group, payrollContactIds) {
  return [...group].sort((a, b) => {
    const pa = payrollContactIds.has(String(a.id)) ? 1_000_000 : 0
    const pb = payrollContactIds.has(String(b.id)) ? 1_000_000 : 0
    if (pb !== pa) return pb - pa
    const prof = profileScore(b.profile) - profileScore(a.profile)
    if (prof !== 0) return prof
    const email = (b.email ? 1 : 0) - (a.email ? 1 : 0)
    if (email !== 0) return email
    return new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
  })[0]
}

/**
 * Baja lógica de empleados duplicados (mismo nombre) y reasigna plantillas de sueldo al contacto que se conserva.
 */
export async function dedupeEmployeeContacts(userId, businessId) {
  const effectiveUserId = getEffectiveUserId(userId, businessId)
  const [{ data: contacts, error: cErr }, { data: payrollRows, error: pErr }] = await Promise.all([
    supabase
      .from('contacts')
      .select('id, name, profile, created_at, email, phone')
      .eq('user_id', effectiveUserId)
      .eq('kind', 'empleado')
      .eq('is_active', true),
    supabase
      .from('recurring_transactions')
      .select('id, contact_id')
      .eq('user_id', effectiveUserId)
      .not('contact_id', 'is', null),
  ])
  if (cErr) throw cErr
  if (pErr) throw pErr

  const payrollContactIds = new Set(
    (payrollRows || []).map((r) => String(r.contact_id)),
  )

  const byName = new Map()
  for (const row of contacts || []) {
    const key = normalizeName(row.name)
    if (!key) continue
    if (!byName.has(key)) byName.set(key, [])
    byName.get(key).push(row)
  }

  const toDeactivate = []
  const reassign = []

  for (const group of byName.values()) {
    if (group.length < 2) continue
    const keeper = pickKeeper(group, payrollContactIds)
    for (const c of group) {
      if (c.id === keeper.id) continue
      toDeactivate.push(c.id)
      if (payrollContactIds.has(String(c.id))) {
        reassign.push({ from: c.id, to: keeper.id })
      }
    }
  }

  if (!toDeactivate.length) return { removed: 0, kept: 0 }

  for (const { from, to } of reassign) {
    const { error } = await supabase
      .from('recurring_transactions')
      .update({ contact_id: to })
      .eq('user_id', effectiveUserId)
      .eq('contact_id', from)
    if (error) throw error
  }

  const now = new Date().toISOString()
  const { error: updErr } = await supabase
    .from('contacts')
    .update({ is_active: false, updated_at: now })
    .eq('user_id', effectiveUserId)
    .in('id', toDeactivate)
  if (updErr) throw updErr

  return { removed: toDeactivate.length, kept: byName.size }
}