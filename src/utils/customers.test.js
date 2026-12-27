import { describe, expect, it } from 'vitest'
import {
  currenciesOf, customerStatus, customerWhatsappUrl, daysBetween, filterCustomers, moneyEntries,
} from './customers'

const TODAY = '2026-12-26'
const base = { first: '2026-06-01', visits: 5, rhythm: 10, last: '2026-12-20', totals: { CUP: 100 } }

describe('customerStatus', () => {
  it('compra cada 10 días: al día 20 sigue activo y al 21 dejó de venir', () => {
    expect(customerStatus({ ...base, last: '2026-12-06' }, TODAY)).toMatchObject({ code: 'active', days: 20, limit: 20 })
    const lost = customerStatus({ ...base, last: '2026-12-05' }, TODAY)
    expect(lost.code).toBe('lost')
    expect(lost.reason).toBe('Suele comprar cada 10 días; lleva 21 días sin venir.')
  })

  it('a quien viene casi a diario se le dan al menos 15 días', () => {
    expect(customerStatus({ ...base, rhythm: 1, last: '2026-12-11' }, TODAY).code).toBe('active')
    expect(customerStatus({ ...base, rhythm: 1, last: '2026-12-10' }, TODAY).code).toBe('lost')
  })

  it('con 1 o 2 visitas se espera 45 días', () => {
    for (const visits of [1, 2]) {
      const c = { ...base, visits, rhythm: null }
      expect(customerStatus({ ...c, last: '2026-11-11' }, TODAY).code).toBe('active')
      expect(customerStatus({ ...c, last: '2026-11-10' }, TODAY).code).toBe('lost')
    }
    expect(customerStatus({ ...base, visits: 1, rhythm: null }, TODAY).reason).toMatch(/Aún no sabemos/)
  })

  it('nuevo = primera compra en los últimos 30 días, salvo que ya haya dejado de venir', () => {
    expect(customerStatus({ first: '2026-11-26', last: '2026-11-26', visits: 1 }, TODAY).code).toBe('new')
    expect(customerStatus({ first: '2026-11-25', last: '2026-11-25', visits: 1 }, TODAY).code).toBe('active')
    expect(customerStatus({ first: '2026-12-01', last: '2026-12-03', visits: 3, rhythm: 1 }, TODAY).code).toBe('lost')
  })

  it('cruza cambio de año y una fecha futura no da negativos', () => {
    expect(daysBetween('2026-12-31', '2027-01-01')).toBe(1)
    expect(daysBetween('2027-01-01', '2026-12-31')).toBe(0)
  })
})

describe('lista de clientes', () => {
  const ana = { ...base, key: 'a', name: 'Ana Núñez', phone: '5355555555', totals: { CUP: 500, USD: 1 } }
  const beto = { ...base, key: 'b', name: 'Beto', phone: null, totals: { USD: 30 }, last: '2026-01-01' }
  const caro = { ...base, key: 'c', name: 'Caro', phone: '5354444444', totals: { CUP: 900 } }
  const list = [ana, beto, caro]
  const keys = (opts) => filterCustomers(list, { today: TODAY, currency: 'CUP', ...opts }).map((c) => c.key)

  it('ordena por la moneda elegida, sin mezclar monedas', () => {
    expect(keys()).toEqual(['c', 'a', 'b'])
    expect(keys({ currency: 'USD' })).toEqual(['b', 'a', 'c'])
    expect(currenciesOf(list)).toEqual(['CUP', 'USD'])
    expect(moneyEntries(ana.totals, 'USD').map((e) => e.currency)).toEqual(['USD', 'CUP'])
  })

  it('filtra y busca por nombre sin tildes o por teléfono', () => {
    expect(keys({ filter: 'lost' })).toEqual(['b'])
    expect(keys({ search: 'nunez' })).toEqual(['a'])
    expect(keys({ search: '5444 44' })).toEqual(['c'])
    expect(keys({ search: 'zzz' })).toEqual([])
  })
})

describe('customerWhatsappUrl', () => {
  const text = (url) => new URL(url).searchParams.get('text')

  it('deja el mensaje escrito según el caso', () => {
    const c = { name: 'Ana', phone: '5355555555' }
    const url = customerWhatsappUrl(c, { businessName: 'La Esquina', lost: true })
    expect(url).toMatch(/^https:\/\/wa\.me\/5355555555\?text=/)
    expect(text(url)).toBe('Hola Ana, te escribo de La Esquina. Hace tiempo que no te vemos. ¿Necesitas algo?')
    expect(text(customerWhatsappUrl(c, {}))).toBe('Hola Ana, te escribo.')
  })

  it('sin teléfono válido no hay enlace', () => {
    expect(customerWhatsappUrl({ name: 'Ana', phone: null }, {})).toBeNull()
  })
})
