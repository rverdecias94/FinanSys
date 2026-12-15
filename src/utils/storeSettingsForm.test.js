import { describe, it, expect } from 'vitest'
import {
  buildSettingsPayload, formFromSettings, parseCoords, sectionDirty, sectionError,
} from './storeSettingsForm'
import { isSetupPending, resolveStoreTab } from './storeTabs'

const saved = { store_enabled: true, catalog_slug: 'mi-tienda', store_name: 'Mi', delivery_pickup: true, store_income_accounts: { CUP: 3 } }

describe('storeSettingsForm', () => {
  it('sin cambios no hay nada sin guardar', () => {
    const form = formFromSettings(saved)
    for (const s of ['basico', 'datos', 'entrega', 'cajas', 'avanzado']) expect(sectionDirty(s, form, saved)).toBe(false)
  })

  it('un cambio solo marca su sección', () => {
    const form = { ...formFromSettings(saved), tagline: 'hola' }
    expect(sectionDirty('datos', form, saved)).toBe(true)
    expect(sectionDirty('entrega', form, saved)).toBe(false)
    expect(sectionDirty('basico', form, saved)).toBe(false)
  })

  it('guardar una sección no arrastra cambios de otra', () => {
    const form = { ...formFromSettings(saved), tagline: 'sin guardar', deliveryShipping: true }
    const p = buildSettingsPayload('entrega', form, saved, 'b1')
    expect(p.deliveryShipping).toBe(true)
    expect(p.tagline).toBe('')
    expect(p.published).toBe(true)
  })

  it('valida enlace, entrega y coordenadas', () => {
    const f = formFromSettings(saved)
    expect(sectionError('datos', { ...f, slug: '-mal' }, saved)).toBe('slug')
    expect(sectionError('datos', { ...f, slug: '' }, saved)).toBe('slug-required')
    expect(sectionError('entrega', { ...f, deliveryPickup: false }, saved)).toBe('delivery')
    expect(sectionError('avanzado', { ...f, locationInput: 'xx' }, saved)).toBe('coords')
  })

  it('las coordenadas guardadas no quedan «sin guardar» por el formato', () => {
    const s = { ...saved, store_lat: 23.1, store_lng: -82.3 }
    expect(sectionDirty('avanzado', { ...formFromSettings(s), locationInput: '23.1, -82.3' }, s)).toBe(false)
    expect(parseCoords('23.1, -82.3')).toEqual({ lat: 23.1, lng: -82.3 })
  })
})

describe('storeTabs', () => {
  it('abre en el asistente si no está publicada y en Pedidos si lo está', () => {
    expect(isSetupPending({ store_enabled: false, catalog_slug: 'x' })).toBe(true)
    expect(isSetupPending(saved)).toBe(false)
    expect(resolveStoreTab(null, { setupPending: true })).toBe('setup')
    expect(resolveStoreTab(null)).toBe('orders')
    expect(resolveStoreTab('setup')).toBe('orders')
    expect(resolveStoreTab('config')).toBe('settings')
  })
})
