import { getStoreSettings, listStoreAccounts } from '@/services/store'
import { getSectionsConfig } from '@/services/sections'
import { getBusinessSettings, patchBusinessFxSettings } from '@/services/businessSettings'
import { ACK_FX_KEY, mergeAcks, normalizeAcks } from '@/utils/configReview'

// F6 — Lectura de lo necesario para revisar las cajas. Cada pieza es opcional: si una falla (p. ej. un
// Cajero sin permiso de lectura) se omite y el aviso simplemente no aparece. Nunca lanza.
export async function getConfigReviewData({ userId, businessId }) {
  if (!businessId) return null
  const safe = (p) => p.catch(() => null)
  const [settings, accounts, sections, business] = await Promise.all([
    safe(getStoreSettings(businessId)),
    safe(listStoreAccounts(businessId)),
    safe(getSectionsConfig(businessId)),
    safe(getBusinessSettings(userId, businessId)),
  ])
  return {
    settings: settings || null,
    accounts: accounts || null,
    sections: sections || { supported: false, sections: [], channelSections: {} },
    acks: normalizeAcks(business?.fx),
  }
}

// Guarda las confirmaciones POR NEGOCIO dentro de business_settings.fx (jsonb existente, sin migración).
// Lee lo último guardado y mezcla, para no pisar confirmaciones hechas desde otro dispositivo.
export async function saveConfigReviewAcks({ userId, businessId, acks }) {
  const current = await getBusinessSettings(userId, businessId)
  const merged = mergeAcks(normalizeAcks(current?.fx), acks)
  await patchBusinessFxSettings(userId, businessId, { [ACK_FX_KEY]: merged })
  return merged
}
