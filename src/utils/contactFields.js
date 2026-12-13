// Campos opcionales de contacto: sitio web y dirección.

const WEBSITE_MAX = 200
const HAS_SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i

/**
 * Normaliza un sitio web escrito a mano.
 * - vacío → ''
 * - sin protocolo ("ejemplo.com") → "https://ejemplo.com"
 * - solo acepta http/https y un dominio con punto; si no, devuelve null (inválido).
 */
export function normalizeWebsite(value) {
  const raw = String(value ?? '').trim()
  if (!raw) return ''
  if (raw.length > WEBSITE_MAX || /\s/.test(raw)) return null
  const candidate = HAS_SCHEME.test(raw) ? raw : `https://${raw}`
  let url
  try {
    url = new URL(candidate)
  } catch {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  if (url.username || url.password) return null
  if (!url.hostname.includes('.') || url.hostname.startsWith('.') || url.hostname.endsWith('.')) return null
  if (candidate.length > WEBSITE_MAX) return null
  return candidate
}

export function isValidWebsite(value) {
  return normalizeWebsite(value) !== null
}

/** URL segura para un <a href>: solo http(s) válido, o null. */
export function safeWebsiteHref(value) {
  const n = normalizeWebsite(value)
  return n ? n : null
}
