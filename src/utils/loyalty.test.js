import { describe, expect, it } from 'vitest'
import {
  applyLoyaltyToLines, discountPctOf, groupLevel, loyaltyDiscountTotals, meetsThresholds,
  recognitionLabel, resolveGroup, suggestTier,
} from './loyalty'

const vip = { id: 'g-vip', name: 'VIP', discount_pct: 10, auto_adjust: true, min_visits_90d: 12, sort: 2, active: true }
const frecuente = { id: 'g-fre', name: 'Frecuente', discount_pct: 5, auto_adjust: true, min_visits_90d: 6, sort: 1, active: true }
const mayorista = { id: 'g-may', name: 'Mayorista', discount_pct: 15, auto_adjust: false, sort: 3, active: true }
const porGasto = { id: 'g-oro', name: 'Oro', discount_pct: 8, auto_adjust: true, min_spend_90d: 20000, spend_currency: 'CUP', sort: 4, active: true }
const GROUPS = [frecuente, vip, mayorista, porGasto]

const line = (over = {}) => ({ productId: 1, name: 'Café', currency: 'CUP', quantity: 1, unit_price: 100, amount: 100, ...over })

describe('discountPctOf', () => {
  it('devuelve 0 sin grupo, inactivo o ≤ 0; acota a 90', () => {
    expect(discountPctOf(null)).toBe(0)
    expect(discountPctOf({ discount_pct: 10, active: false })).toBe(0)
    expect(discountPctOf({ discount_pct: 0 })).toBe(0)
    expect(discountPctOf({ discount_pct: -5 })).toBe(0)
    expect(discountPctOf({ discount_pct: 10 })).toBe(10)
    expect(discountPctOf({ discount_pct: 200 })).toBe(90)
  })
})

describe('applyLoyaltyToLines', () => {
  it('sin % devuelve las líneas igual (sin list_price)', () => {
    const lines = [line()]
    expect(applyLoyaltyToLines(lines, 0)).toBe(lines)
    expect(applyLoyaltyToLines(lines, 0)[0].list_price).toBeUndefined()
  })

  it('aplica 10 % por línea con redondeo a 2 decimales', () => {
    const out = applyLoyaltyToLines([line({ unit_price: 100, quantity: 2 })], 10)
    expect(out[0]).toMatchObject({ list_price: 100, unit_price: 90, amount: 180, loyalty_pct: 10 })
  })

  it('redondea el neto de cada línea (33,33 → con 3 %)', () => {
    const out = applyLoyaltyToLines([line({ unit_price: 9.99, quantity: 3 })], 3)
    // 9.99 * 0.97 = 9.6903 → 9.69 ; ×3 = 29.07
    expect(out[0].unit_price).toBe(9.69)
    expect(out[0].amount).toBe(29.07)
  })

  it('90 % descuenta casi todo pero nunca queda negativo', () => {
    const out = applyLoyaltyToLines([line({ unit_price: 100 })], 90)
    expect(out[0].unit_price).toBe(10)
    expect(out[0].unit_price).toBeGreaterThanOrEqual(0)
  })
})

describe('loyaltyDiscountTotals', () => {
  it('suma el descuento por moneda, sin mezclar', () => {
    const lines = applyLoyaltyToLines(
      [line({ currency: 'CUP', unit_price: 100, quantity: 2 }), line({ productId: 2, currency: 'USD', unit_price: 10, quantity: 1 })],
      10,
    )
    expect(loyaltyDiscountTotals(lines)).toEqual([
      { currency: 'CUP', amount: 20 },
      { currency: 'USD', amount: 1 },
    ])
  })

  it('sin descuento (líneas sin list_price) devuelve vacío', () => {
    expect(loyaltyDiscountTotals([line()])).toEqual([])
  })
})

describe('resolveGroup / groupLevel / recognitionLabel', () => {
  it('resuelve por id y ordena por %', () => {
    expect(resolveGroup('g-vip', GROUPS)).toBe(vip)
    expect(resolveGroup('x', GROUPS)).toBeNull()
    expect(resolveGroup(null, GROUPS)).toBeNull()
    expect(groupLevel(vip)).toBe(10)
  })
  it('reconocimiento = nombre del grupo', () => {
    expect(recognitionLabel(vip)).toBe('VIP')
    expect(recognitionLabel({ name: '  ' })).toBeNull()
  })
})

describe('meetsThresholds', () => {
  it('por visitas', () => {
    expect(meetsThresholds(vip, { visits90: 12 })).toBe(true)
    expect(meetsThresholds(vip, { visits90: 11 })).toBe(false)
  })
  it('por gasto en la moneda del grupo, sin mezclar monedas', () => {
    expect(meetsThresholds(porGasto, { spend90: { CUP: 20000 } })).toBe(true)
    expect(meetsThresholds(porGasto, { spend90: { CUP: 19999 } })).toBe(false)
    expect(meetsThresholds(porGasto, { spend90: { USD: 99999 } })).toBe(false)
  })
  it('un grupo sin umbrales nunca se alcanza por conducta', () => {
    expect(meetsThresholds(mayorista, { visits90: 999, spend90: { CUP: 9e9 } })).toBe(false)
  })
})

describe('suggestTier', () => {
  it('sube al grupo más alto que alcanza cuando no tiene grupo', () => {
    const s = suggestTier({ visits90: 13 }, GROUPS, null)
    expect(s.kind).toBe('up')
    expect(s.group).toBe(vip)
  })

  it('sube de Frecuente a VIP al alcanzar sus visitas', () => {
    const s = suggestTier({ visits90: 12 }, GROUPS, 'g-fre')
    expect(s.kind).toBe('up')
    expect(s.group).toBe(vip)
  })

  it('no sugiere nada si ya está en el nivel que le toca', () => {
    expect(suggestTier({ visits90: 8 }, GROUPS, 'g-fre').kind).toBe('none')
  })

  it('baja solo si el grupo asignado es auto_adjust y ya no cumple sus umbrales', () => {
    const s = suggestTier({ visits90: 7 }, GROUPS, 'g-vip') // VIP pide 12, ahora 7; alcanza Frecuente (6)
    expect(s.kind).toBe('down')
    expect(s.group).toBe(frecuente)
  })

  it('baja a ninguno (quitar grupo) si no alcanza ni el más bajo', () => {
    const s = suggestTier({ visits90: 2 }, GROUPS, 'g-vip')
    expect(s.kind).toBe('down')
    expect(s.group).toBeNull()
  })

  it('un grupo manual (Mayorista) nunca se baja por conducta', () => {
    expect(suggestTier({ visits90: 0, spend90: {} }, GROUPS, 'g-may').kind).toBe('none')
  })

  it('ignora grupos inactivos', () => {
    const groups = [{ ...vip, active: false }, frecuente]
    const s = suggestTier({ visits90: 20 }, groups, null)
    expect(s.group).toBe(frecuente)
  })
})
