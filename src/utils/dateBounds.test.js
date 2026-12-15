import { describe, it, expect } from 'vitest'
import { calendarStartIso, calendarEndIso, calendarMonthIndex, dayStartIso, dayEndIso } from './dateBounds'

// transactions.date mezcla filas "solo fecha" (00:00Z, p. ej. register_counter_sale)
// con medianoche local (04/05Z). Los límites deben ser el día de calendario en UTC
// para que ambas caigan en el mes correcto (ECO-01).
describe('dateBounds (ECO-01)', () => {
  const saleDay1 = '2026-12-01T00:00:00.000Z'
  const nov30 = '2026-11-30T00:00:00.000Z'

  it('inicio de mes = 00:00Z del día 1: la venta del día 1 entra en diciembre', () => {
    const start = calendarStartIso(new Date(2026, 11, 1))
    expect(start).toBe('2026-12-01T00:00:00.000Z')
    expect(saleDay1 >= start).toBe(true)
    expect(nov30 >= start).toBe(false)
  })

  it('fin de mes inclusivo no arrastra el día 1 siguiente', () => {
    const end = calendarEndIso(new Date(2026, 10, 30))
    expect(end).toBe('2026-11-30T23:59:59.999Z')
    expect(saleDay1 <= end).toBe(false)
  })

  it('medianoche local (05:00Z) del día 1 sigue dentro del mes', () => {
    const start = calendarStartIso(new Date(2026, 11, 1))
    expect('2026-12-01T05:00:00.000Z' >= start).toBe(true)
  })

  it('mes de una fila 00:00Z del 1-dic es diciembre (índice 11), no noviembre', () => {
    expect(calendarMonthIndex(saleDay1)).toBe(11)
  })
})

describe('dayStartIso / dayEndIso (presupuestos y nómina)', () => {
  it('un gasto del último día guardado a medianoche local (05:00Z) cae dentro del mes', () => {
    expect('2026-12-31T05:00:00.000Z' <= dayEndIso('2026-12-31')).toBe(true)
    expect('2026-12-31T05:00:00.000Z' >= dayStartIso('2026-12-01')).toBe(true)
  })

  it('el límite final no arrastra el día 1 siguiente', () => {
    expect('2027-01-01T00:00:00.000Z' <= dayEndIso('2026-12-31')).toBe(false)
  })

  it('una fila 00:00Z del día 1 entra en su mes', () => {
    expect('2026-12-01T00:00:00.000Z' >= dayStartIso('2026-12-01')).toBe(true)
  })
})
