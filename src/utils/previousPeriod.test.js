import { describe, it, expect } from 'vitest'
import { getPreviousRange } from './previousPeriod'

const f = (type, a, b) => ({ type, startDate: `${a}T00:00:00.000Z`, endDate: `${b}T23:59:59.999Z` })

describe('getPreviousRange', () => {
  it('diciembre (31 días) → noviembre completo, no octubre', () => {
    const r = getPreviousRange(f('month', '2026-12-01', '2026-12-31'))
    expect(r.startDate).toBe('2026-11-01T00:00:00.000Z')
    expect(r.endDate).toBe('2026-11-30T23:59:59.999Z')
    expect(r.label).toBe('Periodo anterior (noviembre 2026)')
  })
  it('enero pasa a diciembre del año anterior', () => {
    const r = getPreviousRange(f('month', '2026-01-01', '2026-01-31'))
    expect(r.startDate).toBe('2025-12-01T00:00:00.000Z')
    expect(r.endDate).toBe('2025-12-31T23:59:59.999Z')
    expect(r.label).toBe('Periodo anterior (diciembre 2025)')
  })
  it('marzo → febrero de un año no bisiesto', () => {
    expect(getPreviousRange(f('month', '2026-03-01', '2026-03-31')).endDate).toBe('2026-02-28T23:59:59.999Z')
  })
  it('año y trimestre', () => {
    expect(getPreviousRange(f('year', '2026-01-01', '2026-12-31')).label).toBe('Periodo anterior (2025)')
    const q = getPreviousRange(f('quarter', '2026-01-01', '2026-03-31'))
    expect(q.startDate).toBe('2025-10-01T00:00:00.000Z')
    expect(q.endDate).toBe('2025-12-31T23:59:59.999Z')
    expect(q.label).toBe('Periodo anterior (Trimestre 4 2025)')
  })
  it('día y rango libre', () => {
    expect(getPreviousRange(f('day', '2026-12-16', '2026-12-16')).startDate).toBe('2026-12-15T00:00:00.000Z')
    const c = getPreviousRange(f('custom', '2026-12-10', '2026-12-16'))
    expect(c.startDate).toBe('2026-12-03T00:00:00.000Z')
    expect(c.endDate).toBe('2026-12-09T23:59:59.999Z')
  })
})
