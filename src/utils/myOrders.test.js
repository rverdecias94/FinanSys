import { describe, it, expect } from 'vitest'
import {
  MAX_MY_ORDERS, forgetOrders, isTrackingToken, myOrdersKey, orderStatusInfo, orderSteps,
  orderTotals, orderTrackingUrl, readMyOrders, rememberOrder,
} from './myOrders'

function memoryStorage(initial = {}) {
  const data = { ...initial }
  return {
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => { data[k] = String(v) },
    data,
  }
}

const tok = (n) => `tok_${String(n).padStart(20, '0')}`

describe('myOrders', () => {
  it('reconoce tokens válidos', () => {
    expect(isTrackingToken(tok(1))).toBe(true)
    expect(isTrackingToken('corto')).toBe(false)
    expect(isTrackingToken('con espacio y más de veinte')).toBe(false)
    expect(isTrackingToken(null)).toBe(false)
  })

  it('guarda el más nuevo arriba, sin duplicados y con tope', () => {
    const s = memoryStorage()
    rememberOrder('MiTienda', { token: tok(1), orderNumber: 1 }, s)
    rememberOrder('mitienda', { token: tok(2), orderNumber: 2 }, s)
    rememberOrder('mitienda', { token: tok(1), orderNumber: 1 }, s)
    expect(readMyOrders('mitienda', s).map((o) => o.token)).toEqual([tok(1), tok(2)])
    for (let i = 3; i < 40; i++) rememberOrder('mitienda', { token: tok(i) }, s)
    expect(readMyOrders('mitienda', s)).toHaveLength(MAX_MY_ORDERS)
  })

  it('ignora tokens inválidos y datos corruptos', () => {
    const s = memoryStorage({ [myOrdersKey('t')]: '{no es json' })
    expect(readMyOrders('t', s)).toEqual([])
    rememberOrder('t', { token: 'malo' }, s)
    expect(readMyOrders('t', s)).toEqual([])
    expect(readMyOrders('t', null)).toEqual([])
  })

  it('olvida los pedidos que ya no existen', () => {
    const s = memoryStorage()
    rememberOrder('t', { token: tok(1) }, s)
    rememberOrder('t', { token: tok(2) }, s)
    expect(forgetOrders('t', [tok(1)], s).map((o) => o.token)).toEqual([tok(2)])
  })

  it('arma el enlace de seguimiento', () => {
    expect(orderTrackingUrl('https://app.test/', 'mi tienda', tok(1)))
      .toBe(`https://app.test/tienda/mi%20tienda/pedido/${tok(1)}`)
    expect(orderTrackingUrl('https://app.test', 'x', 'malo')).toBeNull()
  })

  it('traduce el estado y los pasos', () => {
    expect(orderStatusInfo('pending').label).toBe('Recibido')
    expect(orderStatusInfo('accepted').label).toBe('Aceptado')
    expect(orderStatusInfo('rejected').label).toBe('Rechazado')
    expect(orderSteps('pending')[1]).toMatchObject({ label: 'Aceptado', done: false })
    expect(orderSteps('rejected')[1]).toMatchObject({ label: 'Rechazado', done: true, bad: true })
  })

  it('suma totales por moneda con la mensajería', () => {
    const order = {
      items: [
        { unit_price: 2.5, quantity: 2, currency: 'USD' },
        { unit_price: 100, quantity: 1.5, currency: 'CUP' },
      ],
      shipping_fee: 50, shipping_currency: 'CUP',
    }
    expect(orderTotals(order)).toEqual([{ currency: 'USD', amount: 5 }, { currency: 'CUP', amount: 200 }])
    expect(orderTotals(null)).toEqual([])
  })
})
