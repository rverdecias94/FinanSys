import { planDisplayName } from '@/lib/plans'

/** Formas de pago del formulario de solicitud (mismas que en Planes). */
export const PAYMENT_METHOD_LABEL = {
  transferencia: 'Transferencia nacional',
  efectivo: 'Efectivo',
  acuerdo: 'Acuerdo comercial',
  otro: 'Otro',
}

export const BILLING_CYCLE_LABEL = {
  monthly: 'mensual',
  quarterly: 'trimestral',
  semiannual: 'semestral',
  annual: 'anual',
}

export function paymentMethodLabel(method) {
  return PAYMENT_METHOD_LABEL[method] || method || ''
}

export function formatUsd(amount) {
  const n = Number(amount)
  if (!Number.isFinite(n)) return ''
  return `${n.toFixed(2)} USD`
}

/** Deja solo dígitos (formato de wa.me). Devuelve '' si no hay número válido. */
export function normalizeWhatsappNumber(raw) {
  const digits = String(raw || '').replace(/\D/g, '')
  return digits.length >= 8 && digits.length <= 15 ? digits : ''
}

/**
 * Mensaje prefabricado para enviar la solicitud de pago por WhatsApp.
 * Solo incluye las líneas con datos (nada de "undefined").
 */
export function buildPaymentRequestMessage({
  businessName,
  planId,
  billingCycle,
  amount,
  paymentMethod,
  contactName,
  contactPhone,
  requestId,
  isRenewal = true,
} = {}) {
  const plan = planDisplayName(planId)
  const cycle = BILLING_CYCLE_LABEL[billingCycle]
  const price = formatUsd(amount)
  const verb = isRenewal ? 'renovar el' : 'activar el'

  let ask = `Quiero ${verb} ${plan}`
  if (cycle) ask += ` (${cycle})`
  if (price) ask += `: ${price}`
  ask += '.'

  const name = String(businessName || '').trim()
  const contact = [String(contactName || '').trim(), String(contactPhone || '').trim()]
    .filter(Boolean)
    .join(' · ')
  const method = paymentMethodLabel(paymentMethod)
  const ref = requestId ? String(requestId).slice(0, 8).toUpperCase() : ''

  return [
    'Hola, te escribo desde Gestia para regularizar el pago.',
    name ? `Negocio: ${name}` : null,
    ask,
    method ? `Forma de pago: ${method}` : null,
    contact ? `Contacto: ${contact}` : null,
    ref ? `Solicitud: #${ref}` : null,
  ]
    .filter(Boolean)
    .join('\n')
}

/** Enlace wa.me. Sin número válido, WhatsApp deja elegir el contacto. */
export function buildWhatsappUrl(text, phone) {
  const digits = normalizeWhatsappNumber(phone)
  const base = digits ? `https://wa.me/${digits}` : 'https://wa.me/'
  return `${base}?text=${encodeURIComponent(String(text || ''))}`
}
