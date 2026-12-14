import { supabase } from '@/config/supabase'

/** Métricas de todos los negocios (solo conteos y fechas). RPC gated por is_system_admin(). */
export async function getAdminBusinessMetrics() {
  const { data, error } = await supabase.rpc('admin_business_metrics')
  if (error) throw error
  return data || { businesses: [], signups_by_week: [], requests_pending: 0 }
}
