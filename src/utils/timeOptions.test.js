import { describe, it, expect } from 'vitest'
import { hourOptions, minuteOptions, splitTime, withHour } from './timeOptions'

describe('timeOptions', () => {
  it('separa la hora, también con segundos (Postgres)', () => {
    expect(splitTime('08:30:00')).toEqual({ hour: '08', minute: '30' })
    expect(splitTime('')).toEqual({ hour: '', minute: '' })
    expect(splitTime(null)).toEqual({ hour: '', minute: '' })
  })

  it('minutos de 5 en 5 y conserva uno ya guardado fuera del paso', () => {
    expect(minuteOptions('08')).toHaveLength(12)
    expect(minuteOptions('08', { current: '03' }).slice(0, 3)).toEqual(['00', '03', '05'])
  })

  it('respeta la hora mínima y quita la hora que se queda sin minutos', () => {
    expect(minuteOptions('11', { min: '11:42' })).toEqual(['45', '50', '55'])
    expect(hourOptions({ min: '11:57' })[0]).toBe('12')
    expect(hourOptions({ min: '24:00' })).toEqual([])
    expect(hourOptions()).toHaveLength(24)
  })

  it('al cambiar la hora conserva el minuto si vale; si no, el primero posible', () => {
    expect(withHour('', '09')).toBe('09:00')
    expect(withHour('12:10', '15', { min: '11:42' })).toBe('15:10')
    expect(withHour('12:10', '11', { min: '11:42' })).toBe('11:45')
  })
})
