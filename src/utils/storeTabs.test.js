import { describe, it, expect } from 'vitest'
import { resolveStoreTab } from './storeTabs'

describe('resolveStoreTab', () => {
  it('Élite: respeta la pestaña de la URL y el asistente si falta publicar', () => {
    expect(resolveStoreTab('orders')).toBe('orders')
    expect(resolveStoreTab('config')).toBe('settings')
    expect(resolveStoreTab(null, { setupPending: true })).toBe('setup')
    expect(resolveStoreTab(null)).toBe('orders')
  })

  it('Ofertas: solo Élite y con la tienda ya publicada', () => {
    expect(resolveStoreTab('offers')).toBe('offers')
    expect(resolveStoreTab('offers', { setupPending: true })).toBe('setup')
    expect(resolveStoreTab('offers', { limited: true })).toBe('products')
  })

  it('Negocio (limited): solo Catálogo y Ajustes; lo demás cae en Catálogo', () => {
    expect(resolveStoreTab('settings', { limited: true })).toBe('settings')
    expect(resolveStoreTab('config', { limited: true })).toBe('settings')
    expect(resolveStoreTab('products', { limited: true })).toBe('products')
    expect(resolveStoreTab('orders', { limited: true })).toBe('products')
    expect(resolveStoreTab('setup', { limited: true, setupPending: true })).toBe('products')
    expect(resolveStoreTab(null, { limited: true })).toBe('products')
  })
})
