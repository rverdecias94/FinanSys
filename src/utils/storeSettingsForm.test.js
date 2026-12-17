import { describe, it, expect } from 'vitest'
import {
  buildSettingsPayload, channelFormFromSettings, formFromSettings, parseCoords, sectionDirty, sectionError,
  supportsChannels,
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

  it('cobros: valida la tarjeta y exige titular', () => {
    const f = formFromSettings(saved)
    expect(sectionError('cobros', f, saved)).toBe(null) // vacío = no acepta transferencias
    expect(sectionError('cobros', { ...f, cardNumber: '1234' }, saved)).toBe('card')
    expect(sectionError('cobros', { ...f, cardNumber: '9224123412341234' }, saved)).toBe('card-holder')
    expect(sectionError('cobros', { ...f, cardNumber: '9224123412341234', cardHolder: 'Ana' }, saved)).toBe(null)
    expect(sectionDirty('cobros', { ...f, cardBank: 'BPA' }, saved)).toBe(true)
    expect(buildSettingsPayload('cobros', { ...f, cardNumber: '9224123412341234', cardHolder: 'Ana' }, saved, 'b1').cardNumber)
      .toBe('9224123412341234')
    expect(buildSettingsPayload('entrega', { ...f, cardNumber: '9224123412341234' }, saved, 'b1').cardNumber).toBe('')
  })

  it('teléfonos: 8 dígitos locales, +53 por defecto al guardar', () => {
    const s = { ...saved, store_whatsapp: '+53 55555555', store_phone: '+5352222222' }
    const f = formFromSettings(s)
    expect(f.whatsapp).toBe('55555555')
    expect(sectionDirty('basico', f, s)).toBe(false)
    expect(sectionError('basico', { ...f, whatsapp: '5555' }, s)).toBe('whatsapp')
    expect(sectionError('datos', { ...f, phone: '123' }, s)).toBe('phone')
    expect(sectionError('basico', { ...f, whatsapp: '' }, s)).toBe(null)
    const p = buildSettingsPayload('datos', { ...f, whatsapp: '53333333' }, s, 'b1')
    expect(p.whatsapp).toBe('+5353333333')
    expect(p.phone).toBe('+5352222222')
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

describe('cajas por canal (F2)', () => {
  const withCh = {
    ...saved,
    store_transfer_accounts: { CUP: 8 },
    channel_accounts: { mostrador: { cash: { CUP: 5 }, transfer: { CUP: 9 } } },
  }

  it('sin la columna channel_accounts no hay canales ni cambios de canal', () => {
    expect(supportsChannels(saved)).toBe(false)
    const form = { ...formFromSettings(saved), channelAccounts: { tienda: { cash: { CUP: 99 }, transfer: {} }, mostrador: { cash: {}, transfer: {} } } }
    expect(sectionDirty('cajas', form, saved)).toBe(false)
    const p = buildSettingsPayload('cajas', form, saved, 'b1')
    expect(p.channelAccounts).toBeUndefined()
    expect(p.incomeAccounts).toEqual({ CUP: 3 })
  })

  it('un negocio sin config nueva ve su ajuste por moneda en Tienda web y Mostrador vacío', () => {
    const f = channelFormFromSettings({ ...saved, channel_accounts: {} })
    expect(f.tienda.cash).toEqual({ CUP: 3 })
    expect(f.mostrador.cash).toEqual({})
    const form = formFromSettings({ ...saved, channel_accounts: {} })
    expect(sectionDirty('cajas', form, { ...saved, channel_accounts: {} })).toBe(false)
  })

  it('el canal pisa al ajuste por moneda y cambiarlo marca «cajas»', () => {
    const f = channelFormFromSettings(withCh)
    expect(f.tienda.transfer).toEqual({ CUP: 8 })
    expect(f.mostrador).toEqual({ cash: { CUP: 5 }, transfer: { CUP: 9 } })
    const form = formFromSettings(withCh)
    expect(sectionDirty('cajas', form, withCh)).toBe(false)
    const changed = { ...form, channelAccounts: { ...form.channelAccounts, mostrador: { cash: { CUP: '6' }, transfer: { CUP: 9 } } } }
    expect(sectionDirty('cajas', changed, withCh)).toBe(true)
    expect(sectionDirty('datos', changed, withCh)).toBe(false)
  })

  it('guardar cajas manda los canales y deja el ajuste por moneda = Tienda web', () => {
    const form = formFromSettings(withCh)
    const edited = { ...form, channelAccounts: { ...form.channelAccounts, tienda: { cash: { CUP: '7' }, transfer: {} } } }
    const p = buildSettingsPayload('cajas', edited, withCh, 'b1')
    expect(p.channelAccounts.tienda.cash).toEqual({ CUP: '7' })
    expect(p.incomeAccounts).toEqual({ CUP: '7' })
    expect(p.transferAccounts).toEqual({})
  })

  it('guardar otra sección no manda canales ni cambia las cajas guardadas', () => {
    const form = { ...formFromSettings(withCh), tagline: 'x' }
    const p = buildSettingsPayload('datos', form, withCh, 'b1')
    expect(p.channelAccounts).toBeUndefined()
    expect(p.incomeAccounts).toEqual({ CUP: 3 })
    expect(p.transferAccounts).toEqual({ CUP: 8 })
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
