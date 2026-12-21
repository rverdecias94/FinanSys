import { describe, it, expect } from 'vitest'
import { normalizeWeekdays, snapToWeekday, weekdaysLabel, isoWeekday } from './weekdays'
import { advanceRecurringDateLocal } from './recurringSchedule'
import { expandRecurringOccurrences } from './cashRadar'
import { monthlySalaryProjection } from './salaryProjection'

describe('normalizeWeekdays', () => {
  it('ordena, quita repetidos e inválidos', () => {
    expect(normalizeWeekdays([5, 1, 1, 3, 9, 0])).toEqual([1, 3, 5])
  })
  it('todos los días, vacío o no-array = null', () => {
    expect(normalizeWeekdays([1, 2, 3, 4, 5, 6, 7])).toBeNull()
    expect(normalizeWeekdays([])).toBeNull()
    expect(normalizeWeekdays(null)).toBeNull()
  })
})

describe('snapToWeekday / isoWeekday', () => {
  it('sábado → lunes con lunes a viernes', () => {
    const sat = new Date(2026, 11, 19) // sáb 19 dic 2026
    expect(isoWeekday(sat)).toBe(6)
    const r = snapToWeekday(sat, [1, 2, 3, 4, 5])
    expect([r.getFullYear(), r.getMonth(), r.getDate()]).toEqual([2026, 11, 21])
  })
  it('día permitido se queda igual', () => {
    const fri = new Date(2026, 11, 18)
    expect(snapToWeekday(fri, [1, 2, 3, 4, 5]).getDate()).toBe(18)
  })
  it('sin restricción no mueve la fecha', () => {
    expect(snapToWeekday(new Date(2026, 11, 19), null).getDate()).toBe(19)
  })
})

describe('weekdaysLabel', () => {
  it('casos comunes', () => {
    expect(weekdaysLabel([1, 2, 3, 4, 5])).toBe('Lunes a viernes')
    expect(weekdaysLabel([6, 7])).toBe('Fines de semana')
    expect(weekdaysLabel([1, 3, 5])).toBe('lun, mié y vie')
    expect(weekdaysLabel([2])).toBe('Martes')
    expect(weekdaysLabel(null)).toBeNull()
  })
})

describe('integración con fechas recurrentes', () => {
  it('viernes + 1 día laborable = lunes', () => {
    expect(advanceRecurringDateLocal('2026-12-18', 'daily', [1, 2, 3, 4, 5])).toBe('2026-12-21')
  })
  it('sin días elegidos avanza un día', () => {
    expect(advanceRecurringDateLocal('2026-12-18', 'daily')).toBe('2026-12-19')
  })
  it('el radar de caja no genera fines de semana', () => {
    const occ = expandRecurringOccurrences(
      { is_active: true, next_run: '2026-12-18', frequency: 'daily', weekdays: [1, 2, 3, 4, 5], amount: 10, type: 'expense', currency: 'CUP' },
      new Date(2026, 11, 18),
      new Date(2026, 11, 24),
    )
    expect(occ.map((o) => o.date)).toEqual(['2026-12-18', '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24'])
  })
  it('proyección mensual de nómina diaria usa los días elegidos', () => {
    const base = { category: 'Nómina', amount: 100, frequency: 'daily' }
    expect(monthlySalaryProjection([base])).toBe(3000)
    expect(monthlySalaryProjection([{ ...base, weekdays: [1, 2, 3, 4, 5] }])).toBeCloseTo((100 * 5 * 52) / 12, 5)
  })
})
