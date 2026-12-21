import { describe, it, expect } from 'vitest'
import { formatCatchupDates, catchupMessage } from './recurringCatchup'

describe('formatCatchupDates', () => {
  it('agrupa días del mismo mes', () => {
    expect(formatCatchupDates(['2026-12-18', '2026-12-19', '2026-12-20'])).toBe('18, 19 y 20 dic.')
  })
  it('un solo día', () => {
    expect(formatCatchupDates(['2026-12-18'])).toBe('18 dic.')
  })
  it('cruza de mes', () => {
    expect(formatCatchupDates(['2026-11-30', '2026-12-01'])).toBe('30 nov. y 1 dic.')
  })
  it('vacío', () => {
    expect(formatCatchupDates([])).toBe('')
    expect(formatCatchupDates(null)).toBe('')
  })
})

describe('catchupMessage', () => {
  it('sin movimientos nuevos: ya estaba anotado', () => {
    expect(catchupMessage({ created: 0 })).toEqual({ kind: 'info', text: 'Ese movimiento ya estaba anotado.' })
    expect(catchupMessage(null).kind).toBe('info')
  })
  it('uno: mensaje de siempre', () => {
    expect(catchupMessage({ created: 1, dates: ['2026-12-20'] })).toEqual({ kind: 'success', text: 'Pago registrado' })
  })
  it('varios: dice cuántos y qué días', () => {
    const m = catchupMessage({ created: 3, dates: ['2026-12-18', '2026-12-19', '2026-12-20'], more: false })
    expect(m.kind).toBe('success')
    expect(m.text).toContain('3 pagos registrados (18, 19 y 20 dic.)')
    expect(m.text).not.toContain('Quedan')
  })
  it('avisa si quedan más', () => {
    expect(catchupMessage({ created: 24, dates: ['2026-11-01'], more: true }).text).toContain('Quedan más')
  })
})
