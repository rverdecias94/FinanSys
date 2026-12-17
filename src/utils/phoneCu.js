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
