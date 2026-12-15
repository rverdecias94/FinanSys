import { describe, it, expect } from 'vitest'
import { buildCrudSuccessMessage } from '@/services/notifyWrap'

describe('buildCrudSuccessMessage — género', () => {
  it('Movimiento (m) / Repetición (f) actualizada', () => {
    expect(buildCrudSuccessMessage('update', 'transactions')).toBe('Movimiento actualizado correctamente')
    expect(buildCrudSuccessMessage('update', 'recurring_transactions')).toBe('Repetición actualizada correctamente')
    expect(buildCrudSuccessMessage('update', 'accounts')).toBe('Cuenta actualizada correctamente')
  })

  it('masculino: Contacto / Producto actualizado', () => {
    expect(buildCrudSuccessMessage('update', 'contacts')).toBe('Contacto actualizado correctamente')
    expect(buildCrudSuccessMessage('update', 'products')).toBe('Producto actualizado correctamente')
  })

  it('Operación por defecto es femenino', () => {
    expect(buildCrudSuccessMessage('update', 'tabla_desconocida')).toBe('Operación actualizada correctamente')
  })
})