import { describe, expect, it } from 'vitest'
import { allocatePayments, buildCounterSaleArgs } from './posTicket'
import { buildReceipt, receiptText } from './posReceipt'

const rates = { CUP: 1, USD: 500 }
const cash = (currency, amountText) => ({ method: 'cash', currency, amountText })
const transfer = (currency, amountText, hasProof = true) => ({ method: 'transfer', currency, amountText, hasProof })

describe('allocatePayments (cobros múltiples, espejo del servidor)', () => {
  const ref = [{ currency: 'CUP', amount: 7000 }, { currency: 'USD', amount: 12 }]

  it('caso de referencia: transferencia CUP + efectivo CUP + efectivo USD → cubierto, sin vuelto', () => {
    const a = allocatePayments({ totals: ref, rates, payments: [transfer('CUP', '4000'), cash('CUP', '3000'), cash('USD', '12')] })
    expect(a).toMatchObject({ valid: true, error: null, change: null, covered: true })
  })

  it('pago corto: error claro y lo que falta', () => {
    const same = allocatePayments({ totals: [{ currency: 'CUP', amount: 7000 }], rates, payments: [cash('CUP', '6000')] })
    expect(same).toMatchObject({ valid: false, error: 'short' })
    expect(same.remaining.CUP).toBe(1000)
    const cross = allocatePayments({ totals: [{ currency: 'CUP', amount: 3000 }], rates, payments: [cash('USD', '1')] })
    expect(cross).toMatchObject({ valid: false, error: 'short', shortCup: 2500 })
  })

  it('efectivo en otra moneda cubre a la tasa de hoy y el vuelto sale en CUP por defecto', () => {
    const a = allocatePayments({ totals: [{ currency: 'CUP', amount: 3000 }], rates, payments: [cash('USD', '10')] })
    expect(a.valid).toBe(true)
    expect(a.change).toEqual({ currency: 'CUP', amount: 2000 })
    const usd = allocatePayments({ totals: [{ currency: 'CUP', amount: 3000 }], rates, payments: [cash('USD', '10')], changeCurrency: 'USD' })
    expect(usd.change).toEqual({ currency: 'USD', amount: 4 })
  })

  it('sobrante en la misma moneda: vuelto en esa moneda, sin tasa', () => {
    const a = allocatePayments({ totals: [{ currency: 'CUP', amount: 3000 }], rates: {}, payments: [cash('CUP', '5000')] })
    expect(a).toMatchObject({ valid: true, change: { currency: 'CUP', amount: 2000 } })
  })

  it('cobro entre monedas sin tasa → error rate', () => {
    const a = allocatePayments({ totals: [{ currency: 'CUP', amount: 3000 }], rates: { CUP: 1 }, payments: [cash('USD', '10')] })
    expect(a).toMatchObject({ valid: false, error: 'rate' })
  })

  it('la transferencia no puede pasarse de su moneda y exige comprobante', () => {
    const tot = [{ currency: 'CUP', amount: 3000 }]
    expect(allocatePayments({ totals: tot, rates, payments: [transfer('CUP', '5000')] }))
      .toMatchObject({ valid: false, error: 'transfer_excess', errorCurrency: 'CUP' })
    expect(allocatePayments({ totals: tot, rates, payments: [transfer('CUP', '3000', false)] }))
      .toMatchObject({ valid: false, error: 'proof' })
  })

  it('importes vacíos o inválidos → error amount', () => {
    expect(allocatePayments({ totals: ref, rates, payments: [cash('CUP', '')] }).error).toBe('amount')
    expect(allocatePayments({ totals: ref, rates, payments: [] }).error).toBe('amount')
  })
})

describe('buildCounterSaleArgs con cobros múltiples', () => {
  const lines = [{ productId: 1, quantity: 1, unit_price: 3000 }]
  it('envía payments y no el método único; el payload viejo sigue igual', () => {
    const multi = buildCounterSaleArgs({
      lines, method: 'other', label: 'x', received: { CUP: 5 }, localDate: '2026-12-16', clientUuid: 'u',
      payments: [
        { method: 'transfer', currency: 'CUP', amount: 4000, proofUrl: 'https://p' },
        { method: 'cash', currency: 'USD', amount: 12 },
      ],
      changeCurrency: 'USD',
    })
    expect(multi.payload.payments).toEqual([
      { method: 'transfer', currency: 'CUP', amount: 4000, proof_url: 'https://p' },
      { method: 'cash', currency: 'USD', amount: 12 },
    ])
    expect(multi.payload.change_currency).toBe('USD')
    for (const k of ['payment_method', 'payment_label', 'received', 'pay_currency']) expect(multi.payload).not.toHaveProperty(k)

    const legacy = buildCounterSaleArgs({ lines, method: 'cash', received: { CUP: 5000 }, localDate: '2026-12-16', clientUuid: 'u' })
    expect(legacy.payload).toEqual({ payment_method: 'cash', local_date: '2026-12-16', received: { CUP: 5000 } })
  })
})

describe('comprobante con varios cobros', () => {
  it('lista cada cobro y el vuelto en el texto de WhatsApp', () => {
    const r = buildReceipt({
      folio: 'R-000001', lines: [{ name: 'Café', quantity: 1, unit_price: 3000, currency: 'CUP', amount: 3000 }],
      totals: [{ currency: 'CUP', amount: 3000 }], method: 'cash',
      payments: [{ method: 'transfer', currency: 'CUP', amount: 1000 }, { method: 'cash', currency: 'USD', amount: 10 }],
      changeGiven: { currency: 'CUP', amount: 3000 },
    })
    const t = receiptText(r)
    expect(t).toContain('Transferencia CUP')
    expect(t).toContain('Efectivo USD')
    expect(t).toContain('Vuelto')
    expect(t).not.toContain('Pago: Efectivo')
  })
})
