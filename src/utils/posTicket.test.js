import { describe, expect, it } from 'vitest'
import {
  buildCounterSaleArgs, buildLines, crossPayment, defaultAccountId, exactTender, findProductByCode,
  formatLineQty, formatQty, isCrossPayment, isMeasureProduct, maxQty, setLineQty, ticketItemCount,
  posShortcut, ticketTotalCup, totalsByCurrency,
} from './posTicket'

const products = [
  { id: 1, name: 'Refresco', unit_price: 100, currency: 'CUP', stock: 3, barcode: '7501', sku: 'REF-1' },
  { id: 2, name: 'Pan', unit_price: 2.5, currency: 'USD', stock: 10, barcode: null, sku: null },
  { id: 3, name: 'Pan de gloria', unit_price: 5, currency: 'USD', stock: 0, barcode: null, sku: null },
  { id: 4, name: 'Agua', unit_price: 50, currency: 'CUP', stock: 4, barcode: null, sku: null },
]

describe('posTicket: venta por peso (kg, lb, litro)', () => {
  const arroz = { id: 10, name: 'Arroz', unit_price: 2.19, currency: 'USD', stock: 12.5, stock_unit: 'kg' }
  const aceite = { id: 11, name: 'Aceite', unit_price: 3, currency: 'USD', stock: 4.0004, stock_unit: 'liter' }
  const caja = { id: 12, name: 'Galletas', unit_price: 10, currency: 'USD', stock: 7.9, stock_unit: 'box' }

  it('reconoce las medidas y solo ellas admiten decimales', () => {
    expect(isMeasureProduct(arroz)).toBe(true)
    expect(isMeasureProduct(caja)).toBe(false)
    expect(isMeasureProduct({ stock_unit: 'unit' })).toBe(false)
    expect(maxQty(arroz)).toBe(12.5)
    expect(maxQty(aceite)).toBe(4) // 3 decimales, hacia abajo
    expect(maxQty(caja)).toBe(7) // lo de siempre: entero
    expect(setLineQty({}, arroz, 0.73)).toEqual({ 10: 0.73 })
    expect(setLineQty({}, arroz, '2.5')).toEqual({ 10: 2.5 })
    expect(setLineQty({}, caja, 2.7)).toEqual({ 12: 2 })
  })

  it('se puede vender el stock exacto y no más; redondea a 3 decimales; 0 quita la línea', () => {
    expect(setLineQty({}, arroz, 12.5)).toEqual({ 10: 12.5 })
    expect(setLineQty({}, arroz, 99)).toEqual({ 10: 12.5 })
    expect(setLineQty({}, arroz, 0.7349)).toEqual({ 10: 0.735 })
    expect(setLineQty({ 10: 2 }, arroz, 0)).toEqual({})
    expect(setLineQty({}, arroz, -1)).toEqual({})
    expect(setLineQty({}, arroz, 0.0004)).toEqual({})
  })

  it('el total por moneda se redondea una vez a 2 decimales (como el servidor)', () => {
    const lines = buildLines({ 10: 0.733 }, [arroz]) // 0.733 × 2.19 = 1.60527
    expect(lines[0].quantity).toBe(0.733)
    expect(lines[0].stock_unit).toBe('kg')
    expect(totalsByCurrency(lines)).toEqual([{ currency: 'USD', amount: 1.61 }])
    const mixed = buildLines({ 10: 0.5, 12: 2 }, [arroz, caja]) // 1.095 + 20
    expect(totalsByCurrency(mixed)).toEqual([{ currency: 'USD', amount: 21.1 }])
  })

  it('formatea la cantidad con su unidad y cuenta cada línea a granel como 1 artículo', () => {
    expect(formatQty(2.5, arroz)).toBe('2.5 kg')
    expect(formatQty(1, arroz)).toBe('1 kg')
    expect(formatQty(0.125, aceite)).toBe('0.125 litro')
    expect(formatQty(3, caja)).toBe('3')
    const lines = buildLines({ 10: 2.5, 12: 3 }, [arroz, caja])
    expect(formatLineQty(lines[0])).toBe('2.5 kg')
    expect(formatLineQty(lines[1])).toBe('3')
    expect(ticketItemCount(lines)).toBe(4)
  })

  it('la RPC recibe la cantidad decimal tal cual', () => {
    const lines = buildLines({ 10: 0.733 }, [arroz])
    const args = buildCounterSaleArgs({
      lines, customer: null, note: '', method: 'cash', label: '', received: {}, accountOverride: {},
      localDate: '2026-12-14', clientUuid: 'u1',
    })
    expect(args.p_items ?? args.items).toEqual([expect.objectContaining({ product_id: 10, quantity: 0.733 })])
  })
})

describe('posTicket', () => {
  it('limita la cantidad al stock y quita en 0', () => {
    let cart = setLineQty({}, products[0], 99)
    expect(cart).toEqual({ 1: 3 })
    cart = setLineQty(cart, products[0], 0)
    expect(cart).toEqual({})
    expect(maxQty(products[2])).toBe(0)
    expect(setLineQty({}, products[2], 1)).toEqual({})
  })

  it('agrupa subtotales por moneda sin mezclar', () => {
    const lines = buildLines({ 1: 2, 2: 4, 4: 1 }, products)
    expect(totalsByCurrency(lines)).toEqual([
      { currency: 'CUP', amount: 250 },
      { currency: 'USD', amount: 10 },
    ])
  })

  it('descarta líneas de productos agotados o inexistentes', () => {
    expect(buildLines({ 3: 1, 99: 2 }, products)).toEqual([])
  })

  it('resuelve el código escaneado a un único producto', () => {
    expect(findProductByCode(products, '7501').id).toBe(1)
    expect(findProductByCode(products, 'ref-1').id).toBe(1)
    expect(findProductByCode(products, 'pan').id).toBe(2) // nombre exacto gana a parcial
    expect(findProductByCode(products, 'glor').id).toBe(3) // parcial único
    expect(findProductByCode(products, 'a')).toBeNull() // ambiguo
    expect(findProductByCode(products, 'xyz')).toBeNull()
    expect(findProductByCode(products, '  ')).toBeNull()
  })

  it('elige caja por defecto: configurada → Efectivo → null', () => {
    const accounts = [
      { id: 10, name: 'Banco', currency_code: 'CUP' },
      { id: 11, name: 'Efectivo CUP', currency_code: 'CUP' },
      { id: 12, name: 'Efectivo USD', currency_code: 'USD' },
    ]
    expect(defaultAccountId('CUP', accounts, { CUP: '10' })).toBe(10)
    expect(defaultAccountId('CUP', accounts, { CUP: 999 })).toBe(11)
    expect(defaultAccountId('USD', accounts, {})).toBe(12)
    expect(defaultAccountId('EUR', accounts, {})).toBeNull()
  })
})

describe('cobro en otra moneda', () => {
  const rates = { CUP: 1, USD: 970, MLC: 557.14 }
  const cupTotals = [{ currency: 'CUP', amount: 7000 }]

  it('detecta cuándo hay que convertir', () => {
    expect(isCrossPayment(cupTotals, 'USD')).toBe(true)
    expect(isCrossPayment(cupTotals, 'CUP')).toBe(false)
    expect(isCrossPayment(cupTotals, null)).toBe(false)
    expect(isCrossPayment([{ currency: 'CUP', amount: 1 }, { currency: 'USD', amount: 1 }], 'USD')).toBe(true)
  })

  it('7000 CUP pagados con 20 USD: equivale a 19400 CUP y el vuelto es 12400 CUP', () => {
    const x = crossPayment({ totals: cupTotals, rates, payCurrency: 'USD', tenderedText: '20' })
    expect(x).toMatchObject({ rate: 970, totalCup: 7000, tendered: 20, tenderedCup: 19400, changeCup: 12400, valid: true })
  })

  it('avisa lo que falta si no alcanza y exige un importe', () => {
    const short = crossPayment({ totals: cupTotals, rates, payCurrency: 'USD', tenderedText: '5' })
    expect(short).toMatchObject({ valid: false, error: 'short', shortCup: 2150, changeCup: 0 })
    expect(crossPayment({ totals: cupTotals, rates, payCurrency: 'USD', tenderedText: '' })).toMatchObject({ valid: false, error: 'amount' })
    expect(crossPayment({ totals: cupTotals, rates: { CUP: 1 }, payCurrency: 'USD', tenderedText: '20' })).toMatchObject({ valid: false, error: 'rate' })
  })

  it('suma monedas mixtas en CUP y el «exacto» cubre el total a céntimos', () => {
    const totals = [{ currency: 'CUP', amount: 600 }, { currency: 'USD', amount: 2.75 }]
    expect(ticketTotalCup(totals, rates)).toBe(3267.5)
    expect(exactTender(3267.5, 970)).toBe(3.37)
    expect(exactTender(7000, 970)).toBe(7.22)
    expect(exactTender(970, 970)).toBe(1)
    // Siempre sube: nunca deja el pago corto (6998/970 = 7.2144 → 7.22, no 7.21).
    const t = exactTender(6998, 970)
    expect(t).toBe(7.22)
    expect(t * 970).toBeGreaterThanOrEqual(6998)
  })

  it('un ticket en USD pagado en CUP devuelve el cambio en CUP', () => {
    const x = crossPayment({ totals: [{ currency: 'USD', amount: 2.75 }], rates, payCurrency: 'CUP', tenderedText: '3000' })
    expect(x).toMatchObject({ totalCup: 2667.5, tenderedCup: 3000, changeCup: 332.5, valid: true })
  })

  it('buildCounterSaleArgs envía pay_currency/pay_tendered y no `received`', () => {
    const lines = [{ productId: 9, quantity: 1, unit_price: 600, currency: 'CUP' }]
    const args = buildCounterSaleArgs({
      lines, method: 'cash', received: { CUP: 600 }, localDate: '2026-12-10', clientUuid: 'u',
      cross: { currency: 'USD', tendered: 20 },
    })
    expect(args.payload).toMatchObject({ pay_currency: 'USD', pay_tendered: 20, payment_method: 'cash' })
    expect(args.payload.received).toBeUndefined()
    const plain = buildCounterSaleArgs({ lines, method: 'cash', received: { CUP: 600 }, localDate: 'd', clientUuid: 'u' })
    expect(plain.payload.pay_currency).toBeUndefined()
    expect(plain.payload.received).toEqual({ CUP: 600 })
  })

  it('transferencia: viaja el comprobante y payment_kind; sin comprobante no', () => {
    const lines = [{ productId: 9, quantity: 1, unit_price: 600, currency: 'CUP' }]
    const url = 'https://x.supabase.co/storage/v1/object/public/payment-proofs/b/u.webp'
    const t = buildCounterSaleArgs({
      lines, method: 'other', label: 'Transferencia', localDate: 'd', clientUuid: 'u', proofUrl: url,
    })
    expect(t.payload).toMatchObject({
      payment_method: 'other', payment_label: 'Transferencia', payment_kind: 'transfer', payment_proof_url: url,
    })
    const o = buildCounterSaleArgs({ lines, method: 'other', label: 'Tarjeta', localDate: 'd', clientUuid: 'u' })
    expect(o.payload.payment_proof_url).toBeUndefined()
    expect(o.payload.payment_kind).toBeUndefined()
  })
})

describe('posTicket: atajos de teclado', () => {
  it('F2 y Ctrl+Enter cobran; F3 busca; F4 escanea', () => {
    expect(posShortcut({ key: 'F2' })).toBe('checkout')
    expect(posShortcut({ key: 'Enter', ctrlKey: true })).toBe('checkout')
    expect(posShortcut({ key: 'F3' })).toBe('search')
    expect(posShortcut({ key: 'F4' })).toBe('scan')
  })

  it('no secuestra Enter solo (pistola), letras ni combinaciones del navegador', () => {
    expect(posShortcut({ key: 'Enter' })).toBeNull()
    expect(posShortcut({ key: 'a' })).toBeNull()
    expect(posShortcut({ key: 'F3', ctrlKey: true })).toBeNull()
    expect(posShortcut({ key: 'F2', altKey: true })).toBeNull()
    expect(posShortcut({ key: 'Enter', ctrlKey: true, shiftKey: true })).toBeNull()
  })
})
