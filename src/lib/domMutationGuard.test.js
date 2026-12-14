import { describe, it, expect, vi, beforeAll } from 'vitest'
import { installDomMutationGuard, isDomMutationError } from './domMutationGuard'

describe('domMutationGuard', () => {
  beforeAll(() => {
    installDomMutationGuard()
  })

  it('reconoce los errores de nodos movidos por terceros (en español e inglés)', () => {
    expect(isDomMutationError(new Error("Failed to execute 'removeChild' on 'Node': The node to be removed is not a child of this node."))).toBe(true)
    expect(isDomMutationError(new Error("No se pudo ejecutar 'removeChild' en 'Node': El nodo que se va a eliminar no es un hijo de este nodo."))).toBe(true)
    expect(isDomMutationError(new Error("Failed to execute 'insertBefore' on 'Node'"))).toBe(true)
    expect(isDomMutationError(new Error('Otro fallo'))).toBe(false)
  })

  it('removeChild de un nodo que ya no es hijo no lanza', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const parent = document.createElement('div')
    const orphan = document.createElement('span')
    expect(() => parent.removeChild(orphan)).not.toThrow()
    warn.mockRestore()
  })

  it('removeChild normal sigue funcionando', () => {
    const parent = document.createElement('div')
    const child = document.createElement('span')
    parent.appendChild(child)
    parent.removeChild(child)
    expect(parent.childNodes).toHaveLength(0)
  })

  it('insertBefore con referencia ajena no lanza; con referencia propia inserta', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const parent = document.createElement('div')
    const foreignRef = document.createElement('i')
    expect(() => parent.insertBefore(document.createElement('b'), foreignRef)).not.toThrow()
    warn.mockRestore()

    const ref = document.createElement('i')
    parent.appendChild(ref)
    const nuevo = document.createElement('u')
    parent.insertBefore(nuevo, ref)
    expect(parent.firstChild).toBe(nuevo)
  })
})
