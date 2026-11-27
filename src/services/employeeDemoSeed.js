import { supabase } from '@/config/supabase'
import { getEffectiveUserId } from '@/services/team'
import { DEMO_EMPLOYEES } from '@/utils/demoEmployees'

/**
 * Inserta los 5 empleados demo sin toasts por fila (un aviso al final en la UI).
 */
export async function seedDemoEmployees(userId, businessId) {
  const effectiveUserId = getEffectiveUserId(userId, businessId)
  const demoNames = DEMO_EMPLOYEES.map((e) => e.name)
  const { data: existing, error: fetchErr } = await supabase
    .from('contacts')
    .select('name')
    .eq('user_id', effectiveUserId)
    .eq('kind', 'empleado')
    .eq('is_active', true)
    .in('name', demoNames)
  if (fetchErr) throw fetchErr
  const existingNames = new Set((existing || []).map((r) => r.name))
  const missing = DEMO_EMPLOYEES.filter((row) => !existingNames.has(row.name))
  if (!missing.length) return []
  const rows = missing.map((row) => ({
    user_id: effectiveUserId,
    name: row.name,
    kind: 'empleado',
    phone: row.phone || null,
    email: row.email || null,
    notes: row.notes || 'Empleado de ejemplo',
    profile: row.profile || {},
    is_active: true,
  }))
  const { data, error } = await supabase.from('contacts').insert(rows).select('id, name')
  if (error) throw error
  return data || []
}