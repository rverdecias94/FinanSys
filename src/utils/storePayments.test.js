import { describe, expect, it } from 'vitest'
import {
  buildOrderPayment, cartCurrencies, describePaymentPlan, hasTransferPayment,
  methodFor, missingProofCurrencies, orderPaymentEntries, paymentWhatsappLines,
} from './storePayments'

describe('storePayments', () => {
  it('detecta las monedas del carrito sin repetir', () => {
    expect(cartCurrencies([{ currency: 'cup', amount: 1 }, { currency: 'USD', amount: 2 }, { currency: 'CUP', amount: 3 }]))
      .toEqual(['CUP', 'USD'])
  })

  it('método por defecto = efectivo', () => {
    expect(methodFor({}, 'CUP')).toBe('cash')
    expect(methodFor({ CUP: 'transfer' }, 'CUP')).toBe('transfer')
  })

  it('una moneda en efectivo: nada nuevo que enviar', () => {
    expect(buildOrderPayment(['CUP'], {}, {})).toEqual({ payments: null, paymentMethod: null, paymentProofUrl: null })
  })

  it('una moneda por transferencia usa el formato de siempre', () => {
    expect(buildOrderPayment(['CUP'], { CUP: 'transfer' }, { CUP: 'u1' }))
      .toEqual({ payments: null, paymentMethod: 'transfer', paymentProofUrl: 'u1' })
  })

  it('varias monedas todo efectivo: formato de siempre (funciona sin la migración)', () => {
    expect(buildOrderPayment(['CUP', 'USD'], {}, {}).payments).toBeNull()
  })

  it('CUP transferencia + USD efectivo: payments por moneda', () => {
    expect(buildOrderPayment(['CUP', 'USD'], { CUP: 'transfer', USD: 'cash' }, { CUP: 'u1' })).toEqual({
      payments: [{ currency: 'CUP', method: 'transfer', proof_url: 'u1' }, { currency: 'USD', method: 'cash' }],
      paymentMethod: null,
      paymentProofUrl: null,
    })
  })

  it('exige un comprobante por cada moneda en transferencia', () => {
    const methods = { CUP: 'transfer', USD: 'transfer' }
    expect(missingProofCurrencies(['CUP', 'USD'], methods, { CUP: { blob: 1 } })).toEqual(['USD'])
    expect(missingProofCurrencies(['CUP', 'USD'], { USD: 'cash' }, {})).toEqual([])
  })

  it('lee pedidos nuevos y anteriores a F3b', () => {
    const nuevo = { payments: [{ currency: 'CUP', method: 'transfer', proof_url: 'a' }, { currency: 'USD', method: 'cash' }] }
    expect(orderPaymentEntries(nuevo)).toEqual([
      { currency: 'CUP', method: 'transfer', proofUrl: 'a' },
      { currency: 'USD', method: 'cash', proofUrl: null },
    ])
    expect(hasTransferPayment(nuevo)).toBe(true)
    expect(orderPaymentEntries({ payment_method: 'transfer', payment_proof_url: 'z' }))
      .toEqual([{ currency: null, method: 'transfer', proofUrl: 'z' }])
    expect(orderPaymentEntries({ payment_method: null })).toEqual([])
    expect(hasTransferPayment({})).toBe(false)
  })

  it('describe el plan por moneda', () => {
    expect(describePaymentPlan([
      { currency: 'CUP', method: 'transfer' }, { currency: 'USD', method: 'cash' },
    ])).toBe('CUP: Transferencia · USD: Efectivo')
  })

  it('WhatsApp: una transferencia igual que hoy; varias, con cada comprobante', () => {
    expect(paymentWhatsappLines({ entries: [{ currency: 'CUP', method: 'transfer', proofUrl: 'u1' }] }))
      .toEqual(['Pago: Transferencia (comprobante: u1)'])
    expect(paymentWhatsappLines({ entries: [{ currency: 'CUP', method: 'cash' }] })).toEqual([])
    expect(paymentWhatsappLines({
      entries: [{ currency: 'CUP', method: 'transfer', proofUrl: 'u1' }, { currency: 'USD', method: 'cash' }],
    })).toEqual(['Pago por moneda: CUP: Transferencia · USD: Efectivo', 'Comprobante CUP: u1'])
  })
})
