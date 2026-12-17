import { supabase } from '@/config/supabase'
import { normalizeChannelSections, normalizeSections } from '@/utils/sections'

// F4 — Secciones como etiqueta de reporte (migración 20270105). Sin ella todo queda invisible.

const isMissingColumn = (error) =>
  error && (error.code === '42703' || /sections|section_key/i.test(error.message || ''))

/**
 * Lee la configuración. { supported:false } si la migración no está aplicada (o sin red):
 * la UI no muestra nada nuevo.
 */
export async function getSectionsConfig(businessId) {
  if (!businessId) return { supported: false, sections: [], channelSections: {} }
  const { data, error } = await supabase
    .from('business_settings')
    .select('sections, channel_sections')
    .eq('user_id', businessId)
    .maybeSingle()
  if (error) {
    if (isMissingColumn(error)) return { supported: false, sections: [], channelSections: {} }
    throw error
  }
  const sections = normalizeSections(data?.sections)
  return { supported: true, sections, channelSections: normalizeChannelSections(data?.channel_sections, sections) }
}

export async function saveSectionsConfig({ businessId, sections, channelSections }) {
  if (!businessId) throw new Error('No se pudo identificar el negocio')
  const clean = normalizeSections(sections)
  const { data, error } = await supabase
    .from('business_settings')
    .upsert({
      user_id: businessId,
      sections: clean,
      channel_sections: normalizeChannelSections(channelSections, clean),
    }, { onConflict: 'user_id' })
    .select('sections, channel_sections')
    .single()
  if (error) throw error
  const saved = normalizeSections(data.sections)
  return { supported: true, sections: saved, channelSections: normalizeChannelSections(data.channel_sections, saved) }
}

/** Claves de sección que ya tienen movimientos (esas se desactivan en vez de borrarse). */
export async function sectionKeysInUse(businessId, keys) {
  const used = new Set()
  await Promise.all((keys || []).map(async (key) => {
    const { count, error } = await supabase
      .from('transactions')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', businessId)
      .eq('section_key', key)
    if (error) throw error
    if ((count || 0) > 0) used.add(key)
  }))
  return used
}

/** Etiqueta un movimiento ya creado (p. ej. venta manual por RPC). Nunca rompe la operación. */
export async function setTransactionSection(transactionId, sectionKey) {
  if (transactionId == null || !sectionKey) return false
  try {
    const { error } = await supabase
      .from('transactions')
      .update({ section_key: sectionKey })
      .eq('id', Number(transactionId))
    return !error
  } catch {
    return false
  }
}
