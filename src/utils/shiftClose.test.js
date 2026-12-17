import { describe, expect, it } from 'vitest'
import { arqueoPayload, arqueoReady, buildArqueo, differenceWord, parseCashInput } from './shiftClose'

// Dos cajas CUP (efectivo + otra) y una USD; cash_total ya viene neto de vuelto y de fx.
const totals = [
  { account_id: 1, currency: 'CUP', cash_total: '6000', other_total: '3000' },
  { account_id: 2, currency: 'CUP', cash_total: '0', other_total: '0' },
  { account_id: 3, currency: 'USD', cash_total: '30', other_total: '0' },
]

describe('shiftClose', () => {
  it('parsea importes: coma/punto, vacío = null, inválido = NaN', () => {
    expect(parseCashInput('1500')).toBe(1500)
    expect(parseCashInput('12,5')).toBe(12.5)
    expect(parseCashInput('0')).toBe(0)
    expect(parseCashInput('')).toBeNull()
    expect(parseCashInput(undefined)).toBeNull()
    expect(parseCashInput('-1')).toBeNaN()
    expect(parseCashInput('1.234')).toBeNaN()
    expect(parseCashInput('abc')).toBeNaN()
  })

  it('esperado = fondo + efectivo neto por moneda; transferencias aparte', () => {
    const rows = buildArqueo({ totals, opening: { CUP: '1000', USD: '5' }, counted: { CUP: '6950', USD: '35' } })
    expect(rows).toEqual([
      { currency: 'CUP', opening: 1000, sales: 6000, transfers: 3000, expected: 7000, counted: 6950, difference: -50, state: 'short' },
      { currency: 'USD', opening: 5, sales: 30, transfers: 0, expected: 35, counted: 35, difference: 0, state: 'ok' },
    ])
    expect(arqueoReady(rows)).toBe(true)
  })

  it('sobrante, pendiente (sin contar) e inválido', () => {
    const rows = buildArqueo({ totals, opening: {}, counted: { CUP: '6100', USD: 'x' } })
    expect(rows[0]).toMatchObject({ expected: 6000, difference: 100, state: 'over' })
    expect(rows[1]).toMatchObject({ state: 'invalid', difference: null })
    expect(arqueoReady(rows)).toBe(false)
    const pending = buildArqueo({ totals, opening: {}, counted: {} })
    expect(pending.every((r) => r.state === 'pending')).toBe(true)
    expect(arqueoReady(pending)).toBe(false)
  })

  it('un fondo inválido bloquea ese renglón', () => {
    const rows = buildArqueo({ totals, opening: { CUP: '-5' }, counted: { CUP: '10', USD: '30' } })
    expect(rows[0].state).toBe('invalid')
    expect(rows[0].expected).toBeNull()
  })

  it('sin ventas no hay monedas que cuadrar (no se puede cerrar)', () => {
    expect(buildArqueo({ totals: [] })).toEqual([])
    expect(arqueoReady([])).toBe(false)
  })

  it('evita deriva de centavos', () => {
    const [r] = buildArqueo({
      totals: [{ currency: 'USD', cash_total: '0.1', other_total: '0' }],
      opening: { USD: '0.2' }, counted: { USD: '0.3' },
    })
    expect(r.expected).toBe(0.3)
    expect(r.difference).toBe(0)
  })

  it('arma el payload y la palabra del resultado', () => {
    const rows = buildArqueo({ totals, opening: { CUP: '1000' }, counted: { CUP: '7000', USD: '30' } })
    expect(arqueoPayload(rows)).toEqual({ opening: { CUP: 1000, USD: 0 }, counted: { CUP: 7000, USD: 30 } })
    expect(differenceWord(0)).toBe('Cuadra')
    expect(differenceWord(5)).toBe('Sobrante')
    expect(differenceWord(-5)).toBe('Faltante')
    expect(differenceWord(null)).toBe('')
  })
})
