import { describe, expect, it } from 'vitest'
import {
  PASS_THROUGH_CATEGORY, canRegisterCourier, courierAccountOptions, courierSummary,
  parseCourierAmount, suggestedCourierAmount,
} from './orderCourier'

describe('orderCourier', () => {
  it('la categoría de paso es mecánica (oculta como las de divisa)', async () => {
    const { isFxCategory, PASS_THROUGH_CATEGORY: svc } = await import('@/services/finanzas')
    expect(PASS_THROUGH_CATEGORY).toBe(svc)
    expect(isFxCategory(PASS_THROUGH_CATEGORY)).toBe(true)
  })

  it('solo pedidos aceptados con envío', () => {
    expect(canRegisterCourier({ status: 'accepted', delivery_method: 'shipping' })).toBe(true)
    expect(canRegisterCourier({ status: 'accepted', delivery_method: 'pickup' })).toBe(false)
    expect(canRegisterCourier({ status: 'pending', delivery_method: 'shipping' })).toBe(false)
    expect(canRegisterCourier({ status: 'rejected', delivery_method: 'shipping' })).toBe(false)
    expect(canRegisterCourier(null)).toBe(false)
  })

  it('monto sugerido = tarifa del pedido', () => {
    expect(suggestedCourierAmount({ shipping_fee: 500 })).toBe('500')
    expect(suggestedCourierAmount({ shipping_fee: 2.5 })).toBe('2.5')
    expect(suggestedCourierAmount({ shipping_fee: null })).toBe('')
    expect(suggestedCourierAmount({ shipping_fee: 0 })).toBe('')
  })

  it('parsea importes con coma o punto, máx. 2 decimales, > 0', () => {
    expect(parseCourierAmount('450')).toBe(450)
    expect(parseCourierAmount('12,5')).toBe(12.5)
    expect(parseCourierAmount('0')).toBeNull()
    expect(parseCourierAmount('1.234')).toBeNull()
    expect(parseCourierAmount('-3')).toBeNull()
    expect(parseCourierAmount('')).toBeNull()
    expect(parseCourierAmount('abc')).toBeNull()
  })

  it('ordena las cajas con la moneda de la tarifa primero', () => {
    const acc = [
      { id: 1, name: 'Caja', currency_code: 'CUP' },
      { id: 2, name: 'Caja', currency_code: 'USD' },
      { id: 3, name: 'Banco', currency_code: 'USD' },
    ]
    expect(courierAccountOptions(acc, 'USD').map((a) => a.id)).toEqual([3, 2, 1])
    expect(courierAccountOptions(acc).map((a) => a.id)).toEqual([1, 3, 2])
  })

  it('resume entrada/salida y la diferencia en la misma moneda', () => {
    expect(courierSummary([])).toEqual({ collected: null, paid: null, pending: null, diff: null })
    const s = courierSummary([
      { type: 'income', amount: '500.00', currency: 'CUP', account_id: 7 },
      { type: 'expense', amount: '450.00', currency: 'CUP', account_id: 7 },
    ])
    expect(s.collected).toEqual({ amount: 500, currency: 'CUP', accountId: 7 })
    expect(s.paid.amount).toBe(450)
    expect(s.diff).toBe(50)
    expect(s.pending).toBeNull()
    const only = courierSummary([{ type: 'income', amount: 500, currency: 'CUP', account_id: 7 }])
    expect(only.pending.amount).toBe(500)
    const mixed = courierSummary([
      { type: 'income', amount: 500, currency: 'CUP' }, { type: 'expense', amount: 1, currency: 'USD' },
    ])
    expect(mixed.diff).toBeNull()
  })
})
