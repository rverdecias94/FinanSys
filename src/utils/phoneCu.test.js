import { describe, expect, it } from 'vitest'
import { formatPhoneKey, phoneKey } from './phoneCu'

describe('phoneKey', () => {
  it('une las distintas formas de escribir un número cubano', () => {
    for (const v of ['55555555', '5555 5555', '5355555555', '+53 5555-5555', '005355555555', '+5355555555']) {
      expect(phoneKey(v)).toBe('5355555555')
    }
  })

  it('no confunde un número extranjero con uno cubano', () => {
    expect(phoneKey('+34600111222')).toBe('34600111222')
    expect(phoneKey('0034600111222')).toBe('34600111222')
    expect(phoneKey('+34600111222')).not.toBe(phoneKey('34600111'))
  })

  it('lo que no se entiende queda sin identificar', () => {
    for (const v of ['', null, undefined, '555555555', '5555555', '+535555555', 'ana55555555@correo.com', '55555555 / 54444444']) {
      expect(phoneKey(v)).toBeNull()
    }
  })

  it('muestra el número completo', () => {
    expect(formatPhoneKey('5355555555')).toBe('+53 5555 5555')
    expect(formatPhoneKey('34600111222')).toBe('+34600111222')
    expect(formatPhoneKey(null)).toBe('')
  })
})
