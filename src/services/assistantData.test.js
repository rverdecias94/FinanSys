import { describe, it, expect, vi } from 'vitest'

vi.mock('@/services/finanzas', () => ({ getMonthlySummary: vi.fn(), isFxCategory: (c) => c === 'Cambio de moneda' }))
vi.mock('@/services/exchangeRates', () => ({ getExchangeRates: vi.fn() }))
vi.mock('@/services/cashRadar', () => ({ getCashRadar: vi.fn(async (args) => ({ args })) }))

import { radarHorizon, loadIntentData } from './assistantData'
import { getMonthlySummary } from '@/services/finanzas'

describe('radarHorizon', () => {
  it('Negocio mira 15 días y avisa si pidió más', () => {
    expect(radarHorizon(null, false)).toEqual({ days: 15, note: null })
    expect(radarHorizon(30, false).days).toBe(15)
    expect(radarHorizon(30, false).note).toContain('15 días')
  })
  it('Élite usa el horizonte más cercano', () => {
    expect(radarHorizon(null, true)).toEqual({ days: 30, note: null })
    expect(radarHorizon(7, true).days).toBe(15)
    expect(radarHorizon(45, true).days).toBe(60)
    expect(radarHorizon(200, true).days).toBe(90)
  })
})

describe('loadIntentData', () => {
  it('quita las categorías de cambio de moneda', async () => {
    getMonthlySummary.mockResolvedValueOnce({
      expense: { byCurrency: {}, byCategory: { Alquiler: { USD: 1 }, 'Cambio de moneda': { USD: 9 } } },
      income: { byCurrency: {}, byCategory: {} },
    })
    const r = await loadIntentData({ intent: 'gastos_por_categoria', params: { year: 2026, month: 12 } }, {})
    expect(Object.keys(r.monthSummary.expense.byCategory)).toEqual(['Alquiler'])
  })
  it('pasa el horizonte del plan al Radar', async () => {
    const r = await loadIntentData({ intent: 'proyeccion_caja', params: { days: 60 } }, { baseCurrency: 'USD', isElite: false })
    expect(r.radar.args.horizonDays).toBe(15)
    expect(r.horizonNote).toContain('Élite')
  })
  it('intenciones sin datos extra', async () => {
    expect(await loadIntentData({ intent: 'saldo_caja', params: {} }, {})).toBeNull()
  })
})
