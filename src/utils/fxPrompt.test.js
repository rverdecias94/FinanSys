import { describe, it, expect } from 'vitest'
import {
  fxCupLabel,
  fxCupDisplayFromRates,
  fxCupStoredFromDisplay,
  fxCupNeedsBaseCupRate,
  fxCupPromptCurrencies,
  fxCupStorageCodesForCheck,
  fxCupHistoryFromStored,
} from './fxPrompt'

describe('fx CUP-centric', () => {
  it('labels siempre vs CUP', () => {
    expect(fxCupLabel('USD')).toBe('1 USD = ¿cuántos CUP?')
    expect(fxCupLabel('EUR')).toBe('1 EUR = ¿cuántos CUP?')
    expect(fxCupLabel('MLC')).toBe('1 MLC = ¿cuántos CUP?')
  })

  it('lista monedas a preguntar (sin CUP), sin importar la principal', () => {
    expect(fxCupPromptCurrencies('USD', ['USD', 'CUP', 'EUR', 'MLC'])).toEqual(['USD', 'EUR', 'MLC'])
    expect(fxCupPromptCurrencies('CUP', ['CUP', 'USD'])).toEqual(['USD'])
    expect(fxCupPromptCurrencies('MLC', ['MLC', 'USD', 'CUP'])).toEqual(['USD', 'MLC'])
  })

  it('base CUP: 1 USD = 400 CUP ↔ units USD = 0.0025', () => {
    expect(fxCupDisplayFromRates('USD', 'CUP', { USD: { units_per_base: 0.0025 } })).toBe('400')
    expect(fxCupStoredFromDisplay('USD', 'CUP', '400', {})).toEqual({
      currency_code: 'USD',
      units_per_base: 0.0025,
    })
  })

  it('base USD: 1 USD = 800 CUP se guarda en fila CUP', () => {
    expect(fxCupDisplayFromRates('USD', 'USD', { CUP: { units_per_base: 800 } })).toBe('800')
    expect(fxCupStoredFromDisplay('USD', 'USD', '800', {})).toEqual({
      currency_code: 'CUP',
      units_per_base: 800,
    })
  })

  it('base USD + EUR: cruza por CUP', () => {
    const rates = { CUP: { units_per_base: 400 }, EUR: { units_per_base: 0.9 } }
    // CUP/EUR = 400 / 0.9 ≈ 444.444…
    expect(Number(fxCupDisplayFromRates('EUR', 'USD', rates))).toBeCloseTo(400 / 0.9, 5)
    // 1 EUR = 450 CUP → EUR por USD = 400/450
    expect(fxCupStoredFromDisplay('EUR', 'USD', '450', rates)).toEqual({
      currency_code: 'EUR',
      units_per_base: Math.round((400 / 450) * 1e12) / 1e12,
    })
  })

  it('EUR sin tasa CUP/base requiere primero USD→CUP', () => {
    expect(fxCupNeedsBaseCupRate('EUR', 'USD', {})).toBe(true)
    expect(fxCupNeedsBaseCupRate('EUR', 'USD', { CUP: { units_per_base: 400 } })).toBe(false)
    expect(fxCupNeedsBaseCupRate('USD', 'USD', {})).toBe(false)
  })

  it('historial MLC con base USD usa la escala CUP del formulario, no 0–1', () => {
    const cup = [
      { date: '2026-11-12', rate: 900 },
      { date: '2026-11-27', rate: 980 },
    ]
    // Guardado: MLC por 1 USD = CUP/USD ÷ CUP/MLC
    const stored = [
      { date: '2026-11-12', rate: 900 / 805.22 },
      { date: '2026-11-27', rate: 980 / 802 },
    ]
    const points = fxCupHistoryFromStored('MLC', 'USD', stored, cup)
    expect(points.map((p) => p.date)).toEqual(['2026-11-12', '2026-11-27'])
    expect(points[0].rate).toBeCloseTo(805.22, 4)
    expect(points[1].rate).toBeCloseTo(802, 4)
    expect(points.every((p) => p.rate > 1)).toBe(true)
  })

  it('historial USD con base USD deja la tasa CUP tal cual', () => {
    const stored = [
      { date: '2026-11-23', rate: 695 },
      { date: '2026-11-27', rate: 980 },
    ]
    expect(fxCupHistoryFromStored('USD', 'USD', stored, stored)).toEqual([
      { date: '2026-11-23', rate: 695 },
      { date: '2026-11-27', rate: 980 },
    ])
  })

  it('historial con base CUP invierte units_per_base', () => {
    const points = fxCupHistoryFromStored('USD', 'CUP', [
      { date: '2026-11-27', rate: 1 / 980 },
    ])
    expect(points[0].rate).toBeCloseTo(980, 4)
  })

  it('códigos de BD a verificar hoy', () => {
    expect(fxCupStorageCodesForCheck(['USD'], 'CUP')).toEqual(['USD'])
    expect(fxCupStorageCodesForCheck(['USD'], 'USD')).toEqual(['CUP'])
    expect(fxCupStorageCodesForCheck(['USD', 'EUR'], 'USD').sort()).toEqual(['CUP', 'EUR'])
  })
})

import { fxEffectiveBase as _fxEffectiveBase } from './fxPrompt'
describe('fxEffectiveBase', () => {
  it('usa la principal si existe', () => expect(_fxEffectiveBase('usd', ['USD', 'EUR'])).toBe('USD'))
  it('sin principal prefiere CUP', () => expect(_fxEffectiveBase(undefined, ['USD', 'CUP'])).toBe('CUP'))
  it('sin principal ni CUP usa la primera activa', () => expect(_fxEffectiveBase(undefined, ['USD', 'EUR'])).toBe('USD'))
  it('sin monedas devuelve vac�o', () => expect(_fxEffectiveBase(undefined, [])).toBe(''))
})
