import { supabase } from '@/config/supabase'

export async function isSystemAdmin() {
  const { data, error } = await supabase.rpc('is_system_admin')
  if (error) throw error
  return !!data
}
