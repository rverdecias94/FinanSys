// Teléfonos de Cuba: 8 dígitos locales; el +53 va fijo por defecto.
export const CU_PREFIX = '+53'
export const CU_PHONE_LENGTH = 8

/** Dígitos locales (máx. 8). Quita un 53 inicial si el número viene con código de país. */
export function localDigits(value) {
  let d = String(value ?? '').replace(/\D/g, '')
  if (d.length > CU_PHONE_LENGTH && d.startsWith('53')) d = d.slice(2)
  return d.slice(0, CU_PHONE_LENGTH)
}

export const isValidLocalPhone = (value) => localDigits(value).length === CU_PHONE_LENGTH

/** Valor a guardar/enviar: «+5355555555» (vacío si no hay dígitos). */
export const toStoredPhone = (value) => {
  const d = localDigits(value)
  return d ? `${CU_PREFIX}${d}` : ''
}

/** Presentación: «+53 5555 5555». */
export function formatPhone(value) {
  const d = localDigits(value)
  return d.length > 4 ? `${CU_PREFIX} ${d.slice(0, 4)} ${d.slice(4)}` : d ? `${CU_PREFIX} ${d}` : ''
}

/**
 * Llave para reconocer a la misma persona por su teléfono: dígitos internacionales («5355555555»).
 * No recorta como `localDigits`: un número mal escrito devuelve null en vez de parecerse a otro.
 * Debe coincidir con `private.customer_phone_key` (20270123_customer_history.sql).
 */
export function phoneKey(value) {
  const raw = String(value ?? '').trim()
  if (!raw || raw.includes('@')) return null
  let d = raw.replace(/\D/g, '')
  const international = raw.startsWith('+') || d.startsWith('00')
  if (d.startsWith('00')) d = d.slice(2)
  if (!international && d.length === CU_PHONE_LENGTH) return `53${d}`
  if (d.startsWith('53')) return d.length === CU_PHONE_LENGTH + 2 ? d : null
  return international && d.length >= 8 && d.length <= 15 ? d : null
}

/** «5355555555» → «+53 5555 5555»; extranjero → «+34600111222». */
export function formatPhoneKey(key) {
  const d = String(key ?? '')
  if (!d) return ''
  return d.startsWith('53') && d.length === 10 ? formatPhone(d) : `+${d}`
}
