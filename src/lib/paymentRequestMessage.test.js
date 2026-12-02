import { describe, expect, it } from 'vitest'
import {
  buildPaymentRequestMessage,
  buildWhatsappUrl,
  normalizeWhatsappNumber,
} from './paymentRequestMessage'

describe('buildPaymentRequestMessage', () => {
  it('incluye negocio, plan, ciclo, monto, forma de pago, contacto y folio', () => {
    const text = buildPaymentRequestMessage({
      businessName: 'Cafetería La Esquina',
      planId: 'premium',
      billingCycle: 'monthly',
      amount: 10,
      paymentMethod: 'transferencia',
      contactName: 'Ana Pérez',
      contactPhone: '+53 5555 1234',
      requestId: 'ab12cd34-0000-0000-0000-000000000000',
    })
    expect(text).toBe(
      [
        'Hola, te escribo desde Gestia para regularizar el pago.',
        'Negocio: Cafetería La Esquina',
        'Quiero renovar el Plan Negocio (mensual): 10.00 USD.',
        'Forma de pago: Transferencia nacional',
        'Contacto: Ana Pérez · +53 5555 1234',
        'Solicitud: #AB12CD34',
      ].join('\n')
    )
  })

  it('omite líneas sin datos y no muestra undefined', () => {
    const text = buildPaymentRequestMessage({ planId: 'ultra', billingCycle: 'annual' })
    expect(text).not.toMatch(/undefined|null|NaN/)
    expect(text).toContain('Quiero renovar el Plan Élite (anual).')
    expect(text).not.toContain('Negocio:')
    expect(text).not.toContain('Solicitud:')
  })

  it('usa "activar" cuando no es renovación', () => {
    expect(buildPaymentRequestMessage({ planId: 'premium', isRenewal: false })).toContain(
      'Quiero activar el Plan Negocio.'
    )
  })
})

describe('buildWhatsappUrl', () => {
  it('sin número abre el selector de contacto con el texto codificado', () => {
    expect(buildWhatsappUrl('Hola & adiós\nlínea 2')).toBe(
      'https://wa.me/?text=Hola%20%26%20adi%C3%B3s%0Al%C3%ADnea%202'
    )
  })

  it('con número va directo al chat (solo dígitos)', () => {
    expect(buildWhatsappUrl('Hola', '+53 5 555-1234')).toBe('https://wa.me/5355551234?text=Hola')
  })

  it('ignora números inválidos', () => {
    expect(buildWhatsappUrl('Hola', '123')).toBe('https://wa.me/?text=Hola')
  })
})

describe('normalizeWhatsappNumber', () => {
  it('acepta 8-15 dígitos', () => {
    expect(normalizeWhatsappNumber('+1 (305) 555-0101')).toBe('13055550101')
    expect(normalizeWhatsappNumber('1234567')).toBe('')
    expect(normalizeWhatsappNumber('1234567890123456')).toBe('')
    expect(normalizeWhatsappNumber(null)).toBe('')
  })
})
