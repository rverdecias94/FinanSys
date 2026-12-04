import { describe, expect, it } from 'vitest'
import { normalizeZoneInput } from './deliveryZones'

describe('normalizeZoneInput', () => {
  it('recorta municipio/zona y pone la moneda en mayúsculas, fee numérico', () => {
    expect(normalizeZoneInput({ municipio: '  Playa ', zona: ' Miramar ', fee: '500', currency: 'cup' }))
      .toEqual({ municipio: 'Playa', zona: 'Miramar', fee: 500, currency: 'CUP' })
  })

  it('rechaza municipio vacío', () => {
    expect(() => normalizeZoneInput({ municipio: '   ', zona: 'X', fee: 1, currency: 'CUP' })).toThrow()
  })

  it('rechaza zona vacía', () => {
    expect(() => normalizeZoneInput({ municipio: 'Playa', zona: '', fee: 1, currency: 'CUP' })).toThrow()
  })

  it('rechaza fee negativo', () => {
    expect(() => normalizeZoneInput({ municipio: 'Playa', zona: 'Miramar', fee: -5, currency: 'CUP' })).toThrow()
  })

  it('rechaza fee no numérico', () => {
    expect(() => normalizeZoneInput({ municipio: 'Playa', zona: 'Miramar', fee: 'abc', currency: 'CUP' })).toThrow()
  })

  it('rechaza moneda vacía', () => {
    expect(() => normalizeZoneInput({ municipio: 'Playa', zona: 'Miramar', fee: 1, currency: '  ' })).toThrow()
  })
})
