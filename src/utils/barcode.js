// Códigos de barras de producto.
// - Los códigos «de fábrica» (EAN/UPC del empaque) se escanean y se guardan tal cual.
// - Los productos sin código reciben uno INTERNO: EAN-13 con prefijo 20 (rango GS1 de
//   «uso restringido/interno», 020–029), que nunca choca con un código comercial.

export const INTERNAL_PREFIX = '20'

export const digitsOnly = (v) => String(v ?? '').replace(/\D/g, '')

// Dígito de control EAN-13 a partir de los 12 primeros dígitos.
export function ean13CheckDigit(first12) {
  const d = digitsOnly(first12)
  if (d.length !== 12) return null
  let sum = 0
  for (let i = 0; i < 12; i++) sum += Number(d[i]) * (i % 2 === 0 ? 1 : 3)
  return (10 - (sum % 10)) % 10
}

export function isValidEan13(code) {
  const d = String(code ?? '')
  if (!/^\d{13}$/.test(d)) return false
  return ean13CheckDigit(d.slice(0, 12)) === Number(d[12])
}

export const isInternalBarcode = (code) => isValidEan13(code) && String(code).startsWith(INTERNAL_PREFIX)

// EAN-13 interno a partir de un consecutivo (1, 2, 3…): 20 + 10 dígitos + control.
export function buildInternalEan13(seq) {
  const n = Math.floor(Number(seq))
  if (!Number.isFinite(n) || n < 1 || n > 9999999999) return null
  const body12 = `${INTERNAL_PREFIX}${String(n).padStart(10, '0')}`
  return `${body12}${ean13CheckDigit(body12)}`
}

// Consecutivo de un código interno (para sacar el siguiente), o 0 si no lo es.
export function internalSeq(code) {
  return isInternalBarcode(code) ? Number(String(code).slice(2, 12)) : 0
}

// Aviso suave para el formulario: solo si parece un EAN-13/EAN-8/UPC mal digitado.
export function barcodeWarning(code) {
  const d = String(code ?? '').trim()
  if (!d || !/^\d+$/.test(d)) return null
  if (d.length === 13 && !isValidEan13(d)) return 'El dígito de control no coincide: revisa que el código esté completo.'
  return null
}
