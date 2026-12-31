import { describe, expect, it } from 'vitest'
import {
  cartItemsKey, couponStatus, expectedTotals, formatOfferEnd, normalizeCouponCode, offerMargin, offerPercent,
  offerStatus, offersFirst, productsBelowCost, quoteTotals, validateCoupon, validateOffer,
} from './storeOffers'

const product = { id: 1, name: 'Café', unit_price: 1000, currency: 'CUP', avg_cost: 850 }
const offer = { product_id: 1, offer_price: 900, currency: 'CUP', starts_on: '2026-12-20', ends_on: '2026-12-31' }

describe('ofertas', () => {
  it('porcentaje de rebaja, redondeado hacia abajo y nunca 0 %', () => {
    expect(offerPercent(1000, 800)).toBe(20)
    expect(offerPercent(1000, 667)).toBe(33)
    expect(offerPercent(1000, 999)).toBe(1)
    expect(offerPercent(1000, 1000)).toBe(null)
    expect(offerPercent(0, 5)).toBe(null)
  })
  it('estado: incluye los dos días y detecta la oferta que ya no rebaja', () => {
    expect(offerStatus(offer, product, '2026-12-19')).toBe('scheduled')
    expect(offerStatus(offer, product, '2026-12-20')).toBe('active')
    expect(offerStatus(offer, product, '2026-12-31')).toBe('active')
    expect(offerStatus(offer, product, '2027-01-01')).toBe('expired')
    expect(offerStatus(offer, { ...product, unit_price: 900 }, '2026-12-20')).toBe('no_effect')
    expect(offerStatus(offer, { ...product, currency: 'USD' }, '2026-12-20')).toBe('no_effect')
    expect(offerStatus(offer, null, '2026-12-20')).toBe('no_effect')
  })
  it('ganancia, pérdida o costo desconocido', () => {
    expect(offerMargin(900, product)).toEqual({ kind: 'gain', amount: 50, cost: 850 })
    expect(offerMargin(800, product)).toEqual({ kind: 'loss', amount: 50, cost: 850 })
    expect(offerMargin(850, product)).toEqual({ kind: 'even', amount: 0, cost: 850 })
    expect(offerMargin(800, { ...product, avg_cost: 0 })).toEqual({ kind: 'unknown' })
    expect(offerMargin('', product)).toBe(null)
  })
  it('valida la oferta con mensajes claros y acepta coma decimal', () => {
    const ok = { price: '900,50', startsOn: '2026-12-26', endsOn: '2026-12-31' }
    expect(validateOffer(ok, product)).toEqual({ errors: {}, value: { offer_price: 900.5, currency: 'CUP', starts_on: '2026-12-26', ends_on: '2026-12-31' } })
    expect(validateOffer({ ...ok, price: '1000' }, product).errors.price).toMatch(/menor que el precio normal/)
    expect(validateOffer({ ...ok, price: '0' }, product).errors.price).toBeTruthy()
    expect(validateOffer({ ...ok, price: '1.234' }, { ...product, unit_price: 5 }).errors.price).toMatch(/2 decimales/)
    expect(validateOffer({ ...ok, endsOn: '2026-12-25' }, product).errors.endsOn).toBeTruthy()
    expect(validateOffer(ok, null).errors.product).toBeTruthy()
  })
  it('productos con oferta primero, sin cambiar el resto del orden', () => {
    expect(offersFirst([{ id: 1 }, { id: 2, list_price: 5 }, { id: 3 }]).map((p) => p.id)).toEqual([2, 1, 3])
  })
  it('fecha de fin legible, sin desfase de zona horaria', () => {
    expect(formatOfferEnd('2026-12-31', '2026-12-26')).toBe('Hasta el 31 dic')
    expect(formatOfferEnd('2026-12-26', '2026-12-26')).toBe('Solo hoy')
    expect(formatOfferEnd(null, '2026-12-26')).toBe('')
  })
})

describe('cupones', () => {
  const base = { code: 'verano 10', kind: 'percent', value: '10', currency: '', minPurchase: '', endsOn: '2026-12-31', maxUses: '' }
  it('normaliza el código', () => {
    expect(normalizeCouponCode(' verano-10 ñ')).toBe('VERANO10N')
  })
  it('porcentaje: sin moneda ni compra mínima', () => {
    expect(validateCoupon(base, '2026-12-26')).toEqual({ errors: {}, value: {
      code: 'VERANO10', kind: 'percent', value: 10, currency: null, min_purchase: null, ends_on: '2026-12-31', max_uses: null } })
    expect(validateCoupon({ ...base, value: '91' }, '2026-12-26').errors.value).toBeTruthy()
    expect(validateCoupon({ ...base, code: 'ABC' }, '2026-12-26').errors.code).toBeTruthy()
    expect(validateCoupon({ ...base, endsOn: '2026-12-25' }, '2026-12-26').errors.endsOn).toBeTruthy()
    expect(validateCoupon({ ...base, maxUses: '1.5' }, '2026-12-26').errors.maxUses).toBeTruthy()
  })
  it('monto fijo: moneda y compra mínima mayor que el monto', () => {
    const fixed = { ...base, kind: 'amount', value: '5', currency: 'USD', minPurchase: '20', maxUses: '30' }
    expect(validateCoupon(fixed, '2026-12-26').value).toMatchObject({ value: 5, currency: 'USD', min_purchase: 20, max_uses: 30 })
    expect(validateCoupon({ ...fixed, minPurchase: '5' }, '2026-12-26').errors.minPurchase).toBeTruthy()
    expect(validateCoupon({ ...fixed, currency: '' }, '2026-12-26').errors.currency).toBeTruthy()
  })
  it('estado del cupón', () => {
    const c = { is_active: true, ends_on: '2026-12-31', max_uses: 3 }
    expect(couponStatus(c, 2, '2026-12-31')).toBe('active')
    expect(couponStatus(c, 3, '2026-12-31')).toBe('used_up')
    expect(couponStatus(c, 0, '2027-01-01')).toBe('expired')
    expect(couponStatus({ ...c, is_active: false }, 0, '2026-12-26')).toBe('paused')
    expect(couponStatus({ ...c, max_uses: null }, 999, '2026-12-26')).toBe('active')
  })
  it('productos que un porcentaje dejaría por debajo del costo (sin contar los que están en oferta)', () => {
    const list = [product, { ...product, id: 2, avg_cost: 950 }, { ...product, id: 3, avg_cost: 0 }, { ...product, id: 4, avg_cost: 990 }]
    expect(productsBelowCost(list, 10, new Set([4])).map((p) => p.id)).toEqual([2])
  })
})

describe('total que se envía como comprobación', () => {
  const lines = [
    { id: '7', quantity: 8, unit_price: 0.125, currency: 'USD' },
    { id: '8', quantity: 0.733, unit_price: 2.2, currency: 'USD' },
    { id: '9', quantity: 2, unit_price: 900, currency: 'CUP' },
  ]
  it('usa el precio con 2 decimales, igual que el servidor', () => {
    expect(expectedTotals(lines)).toEqual({ USD: 2.65, CUP: 1800 }) // 8 × 0.13 + 1.6126
  })
  it('con cupón manda el total que devolvió la consulta', () => {
    expect(expectedTotals(lines, { totals: { USD: 2, CUP: 1620 }, coupon: { code: 'X' } })).toEqual({ USD: 2, CUP: 1620 })
    expect(expectedTotals(lines, { totals: { USD: 2 }, coupon: null })).toEqual({ USD: 2.65, CUP: 1800 })
  })
  it('totales del carrito con cupón en el orden de las monedas del carrito', () => {
    const totals = [{ currency: 'USD', amount: 3 }, { currency: 'CUP', amount: 1800 }]
    expect(quoteTotals(totals, { totals: { CUP: 1620, USD: 2 }, coupon: { code: 'X' } }))
      .toEqual([{ currency: 'USD', amount: 2 }, { currency: 'CUP', amount: 1620 }])
    expect(quoteTotals(totals, null)).toBe(totals)
  })
  it('la clave del carrito cambia con el precio o la cantidad', () => {
    expect(cartItemsKey(lines)).not.toBe(cartItemsKey([{ ...lines[0], quantity: 1 }, lines[1], lines[2]]))
    expect(cartItemsKey(lines)).not.toBe(cartItemsKey([{ ...lines[0], unit_price: 1 }, lines[1], lines[2]]))
  })
})
