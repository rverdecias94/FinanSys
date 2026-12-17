import { describe, it, expect } from 'vitest'
import {
  normalizeAcks, resolveChannelAccount, reviewChannelConfig, mostradorNotice, mergeAcks, ACK_FX_KEY,
} from './configReview'

const accounts = [
  { id: 1, name: 'Efectivo CUP', currency_code: 'CUP', type: 'cash' },
  { id: 2, name: 'Caja Tienda CUP', currency_code: 'CUP', type: 'cash' },
  { id: 3, name: 'Efectivo USD', currency_code: 'USD', type: 'cash' },
]
const base = { accounts, currencies: ['CUP'] }

describe('resolveChannelAccount', () => {
  it('Mostrador sin caja propia hereda el ajuste de la tienda', () => {
    const r = resolveChannelAccount({ store_income_accounts: { CUP: 2 } }, accounts, 'mostrador', 'cash', 'CUP')
    expect(r).toMatchObject({ source: 'inherited', account: { id: 2 } })
  })
  it('caja propia del canal gana', () => {
    const s = { store_income_accounts: { CUP: 2 }, channel_accounts: { mostrador: { cash: { CUP: 1 } } } }
    expect(resolveChannelAccount(s, accounts, 'mostrador', 'cash', 'CUP')).toMatchObject({ source: 'channel', account: { id: 1 } })
  })
  it('sin config cae en «Efectivo {moneda}» (auto)', () => {
    expect(resolveChannelAccount({}, accounts, 'mostrador', 'cash', 'CUP')).toMatchObject({ source: 'auto', account: { id: 1 } })
  })
  it('caja de otra moneda o inactiva (no está en la lista) no vale', () => {
    const s = { channel_accounts: { tienda: { cash: { CUP: 3, USD: 99 } } } }
    expect(resolveChannelAccount(s, accounts, 'tienda', 'cash', 'CUP').source).toBe('auto')
    expect(resolveChannelAccount(s, accounts, 'tienda', 'cash', 'USD').source).toBe('auto')
  })
})

describe('reviewChannelConfig — Mostrador hereda (a)', () => {
  const settings = { store_income_accounts: { CUP: 2 } }
  it('avisa agrupado por canal con el nombre de la caja', () => {
    const issues = reviewChannelConfig({ ...base, settings })
    expect(issues).toHaveLength(1)
    expect(issues[0].id).toBe('mostrador-inherited')
    expect(issues[0].lines[0]).toBe('Tus cobros del Mostrador en CUP entran en Caja Tienda CUP, la misma caja de la tienda web.')
    expect(issues[0].acks).toEqual({ 'mostrador:cash:CUP': '2' })
    expect(mostradorNotice(issues)).toBe(issues[0])
  })
  it('un solo aviso aunque haya varias monedas', () => {
    const acc = [...accounts, { id: 4, name: 'Caja USD', currency_code: 'USD' }]
    const issues = reviewChannelConfig({ settings, accounts: acc, currencies: ['CUP', 'USD'] })
    expect(issues).toHaveLength(1)
    expect(issues[0].lines).toHaveLength(2)
  })
  it('«Sí, es correcto» lo silencia; si cambia la caja resuelta, vuelve a preguntar', () => {
    const acks = { 'mostrador:cash:CUP': '2' }
    expect(reviewChannelConfig({ ...base, settings, acks })).toEqual([])
    const moved = { store_income_accounts: { CUP: 1 } }
    expect(reviewChannelConfig({ ...base, settings: moved, acks })).toHaveLength(1)
  })
  it('con caja propia no avisa', () => {
    const s = { ...settings, channel_accounts: { mostrador: { cash: { CUP: 1 } } } }
    expect(reviewChannelConfig({ ...base, settings: s })).toEqual([])
  })
  it('negocio simple (una sola caja en la moneda) no recibe ruido', () => {
    expect(reviewChannelConfig({ settings: {}, accounts: [accounts[0]], currencies: ['CUP'] })).toEqual([])
  })
})

describe('reviewChannelConfig — otros avisos', () => {
  it('(b) tienda en automática solo si ya configuraste cajas por canal', () => {
    expect(reviewChannelConfig({ ...base, settings: {} }).map((i) => i.id)).toEqual(['mostrador-inherited'])
    const s = { channel_accounts: { mostrador: { cash: { CUP: 2 } } } }
    expect(reviewChannelConfig({ ...base, settings: s }).map((i) => i.id)).toEqual(['tienda-auto'])
  })
  it('(c) caja del canal inactiva/eliminada/otra moneda', () => {
    const s = { channel_accounts: { tienda: { cash: { CUP: 77 } }, mostrador: { transfer: { CUP: 3 } } } }
    const ids = reviewChannelConfig({ ...base, settings: s }).map((i) => i.id)
    expect(ids).toContain('channel-invalid-tienda')
    expect(ids).toContain('channel-invalid-mostrador')
  })
  it('(c) «Está bien así» silencia por id de caja', () => {
    const s = { channel_accounts: { tienda: { cash: { CUP: 77 } } } }
    const acks = { 'invalid:tienda:cash:CUP': '77' }
    expect(reviewChannelConfig({ ...base, settings: s, acks }).map((i) => i.id)).not.toContain('channel-invalid-tienda')
  })
  it('(d) secciones definidas con canales sin sección por defecto', () => {
    const sections = [{ key: 'bar', name: 'Bar' }]
    const issues = reviewChannelConfig({
      settings: { channel_accounts: { tienda: { cash: { CUP: 2 } }, mostrador: { cash: { CUP: 1 } } } },
      accounts, currencies: ['CUP'], sections, channelSections: { tienda: 'bar', mostrador: null }, sectionsSupported: true,
    })
    expect(issues).toHaveLength(1)
    expect(issues[0]).toMatchObject({ id: 'sections-channel-missing', acks: { 'sections:channels': 'mostrador' } })
    expect(issues[0].lines[0]).toMatch(/^Mostrador:/)
  })
  it('(d) sin secciones o sin soporte no avisa', () => {
    const settings = { channel_accounts: { tienda: { cash: { CUP: 2 } }, mostrador: { cash: { CUP: 1 } } } }
    expect(reviewChannelConfig({ ...base, settings, sections: [], sectionsSupported: true })).toEqual([])
    expect(reviewChannelConfig({ ...base, settings, sections: [{ key: 'a', name: 'A' }], sectionsSupported: false })).toEqual([])
  })
})

describe('acks', () => {
  it('normalizeAcks es defensivo', () => {
    expect(normalizeAcks(undefined)).toEqual({})
    expect(normalizeAcks({ [ACK_FX_KEY]: 'x' })).toEqual({})
    expect(normalizeAcks({ [ACK_FX_KEY]: { a: 2, b: null } })).toEqual({ a: '2' })
  })
  it('mergeAcks conserva lo anterior', () => {
    expect(mergeAcks({ a: '1' }, { b: '2' })).toEqual({ a: '1', b: '2' })
  })
})
