import { describe, expect, it } from 'vitest'
import { looksEnglish } from './notifications'

describe('looksEnglish', () => {
  it('detecta mensajes técnicos en inglés', () => {
    expect(looksEnglish('User ID is required')).toBe(true)
    expect(looksEnglish('null value in column "amount" violates not-null constraint')).toBe(true)
    expect(looksEnglish('Access Denied: Product does not belong to user')).toBe(true)
  })

  it('no confunde los mensajes en español', () => {
    expect(looksEnglish('No se pudo identificar tu cuenta. Vuelve a iniciar sesión.')).toBe(false)
    expect(looksEnglish('Ese período está cerrado.')).toBe(false)
    expect(looksEnglish('El monto supera lo pendiente')).toBe(false)
    expect(looksEnglish('')).toBe(false)
  })
})
