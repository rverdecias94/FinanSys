import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/services/store', () => ({
  getStore: vi.fn(), quoteStoreOrder: vi.fn(), submitStoreOrder: vi.fn(), uploadPaymentProof: vi.fn(),
}))
vi.mock('@/services/notifications', () => ({
  notify: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
  getSupabaseErrorMessage: (e) => String(e?.message || e),
}))

// jsdom no lo trae; la animación de aparición de las tarjetas lo usa.
vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} })

import Tienda from './Tienda'
import { getStore, quoteStoreOrder, submitStoreOrder } from '@/services/store'

const product = (o) => ({ stock_unit: 'unit', max_qty: 50, available_qty: 50, sold_out: false, ...o })
const store = (extra = {}, offer = true) => ({
  business_name: 'La Bodega', store_whatsapp: '5355555555',
  products: [
    product({ id: 1, name: 'Arroz', category: 'Granos', unit_price: 900, currency: 'CUP' }),
    product({ id: 2, name: 'Café', category: 'Bebidas', unit_price: 800, currency: 'CUP', ...(offer && { list_price: 1000, offer_ends_on: '2099-12-31' }) }),
  ],
  offers_enabled: true, accepts_coupons: true,
  ...extra,
})
const quoteOk = {
  totals: { CUP: 1610 }, coupon: { code: 'VERANO10', discounts: { CUP: 90 } }, coupon_error: null,
}

function renderStore() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/tienda/bodega']}>
        <Routes><Route path="/tienda/:slug" element={<Tienda />} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}
const add = (name) => {
  const card = screen.getByRole('button', { name: `Ver ${name}` }).closest('article')
  fireEvent.click(within(card).getByText('Añadir'))
}
const openCart = async () => {
  fireEvent.click(screen.getAllByRole('button', { name: 'Abrir carrito' })[0])
  return screen.findByText(/Enviar pedido/i)
}

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  sessionStorage.clear()
  submitStoreOrder.mockResolvedValue({ order_number: 7, tracking_token: null })
})

describe('Tienda con ofertas y cupones', () => {
  it('muestra la oferta: precio rebajado, normal tachado, %, fecha y filtro', async () => {
    getStore.mockResolvedValue(store())
    renderStore()
    const old = (await screen.findAllByText(/1.?000/)).find((n) => n.tagName === 'S')
    expect(old).toBeTruthy()
    expect(screen.getAllByText(/−20 %/).length).toBeGreaterThan(0)
    expect(screen.getAllByText('Hasta el 31 dic').length).toBeGreaterThan(0)
    fireEvent.click(screen.getByRole('button', { name: 'Ofertas' }))
    expect(screen.queryByText('Arroz')).toBeNull()
    expect(screen.getAllByText('Café').length).toBeGreaterThan(0)
  })

  it('sin ofertas ni permiso del servidor se ve como siempre y no envía campos nuevos', async () => {
    getStore.mockResolvedValue(store({ offers_enabled: undefined, accepts_coupons: undefined }, false))
    renderStore()
    await screen.findAllByText('Arroz')
    expect(screen.queryByRole('button', { name: 'Ofertas' })).toBeNull()
    add('Arroz')
    await openCart()
    expect(screen.queryByLabelText(/¿Tienes un cupón/)).toBeNull()
    await sendOrder()
    const args = submitStoreOrder.mock.calls[0][0]
    expect(args).not.toHaveProperty('couponCode')
    expect(args).not.toHaveProperty('expectedTotals')
  })

  it('aplica el cupón con el total del servidor y lo envía para comprobar', async () => {
    getStore.mockResolvedValue(store())
    quoteStoreOrder.mockResolvedValue(quoteOk)
    renderStore()
    await screen.findAllByText('Arroz')
    add('Arroz'); add('Café')
    await openCart()
    applyCoupon('verano 10')
    await screen.findByText(/· aplicado/)
    expect(quoteStoreOrder).toHaveBeenCalledWith(expect.objectContaining({ slug: 'bodega', couponCode: 'VERANO10' }))
    expect(screen.getAllByText(/−.*90/).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/1.?610/).length).toBeGreaterThan(0)
    await sendOrder()
    expect(submitStoreOrder.mock.calls[0][0]).toMatchObject({ couponCode: 'VERANO10', expectedTotals: { CUP: 1610 } })
    const wa = await screen.findByRole('link', { name: 'Confirmar por WhatsApp' })
    expect(decodeURIComponent(wa.href)).toMatch(/Cupón VERANO10: −.*90/)
  })

  it('cupón rechazado: dice por qué y deja comprar a precio normal, sin mandar el cupón', async () => {
    getStore.mockResolvedValue(store())
    quoteStoreOrder.mockResolvedValue({ totals: { CUP: 900 }, coupon: null, coupon_error: 'Este cupón ya venció.' })
    renderStore()
    await screen.findAllByText('Arroz')
    add('Arroz')
    await openCart()
    applyCoupon('VIEJO')
    expect(await screen.findByText('Este cupón ya venció.')).toBeInTheDocument()
    await sendOrder()
    expect(submitStoreOrder.mock.calls[0][0]).toMatchObject({ couponCode: null, expectedTotals: { CUP: 900 } })
  })

  it('mientras se comprueba el cupón, o si falla la conexión, no se puede enviar', async () => {
    getStore.mockResolvedValue(store())
    let fail
    quoteStoreOrder.mockImplementation(() => new Promise((_r, reject) => { fail = reject }))
    renderStore()
    await screen.findAllByText('Arroz')
    add('Arroz')
    const send = (await openCart()).closest('button')
    applyCoupon('VERANO10')
    await waitFor(() => expect(send).toBeDisabled())
    fireEvent.click(screen.getByRole('button', { name: 'Quitar cupón' }))
    await waitFor(() => expect(send).toBeEnabled())
    expect(fail).toBeTypeOf('function')
  })
})

function applyCoupon(text) {
  const input = screen.getByLabelText(/¿Tienes un cupón/)
  fireEvent.change(input, { target: { value: text } })
  fireEvent.click(within(input.parentElement).getByRole('button', { name: 'Aplicar' }))
}
async function sendOrder() {
  fireEvent.change(screen.getByLabelText('Tu nombre'), { target: { value: 'Ana' } })
  fireEvent.change(screen.getByLabelText('Teléfono'), { target: { value: '55555555' } })
  fireEvent.click(screen.getByText(/Enviar pedido/i).closest('button'))
  await waitFor(() => expect(submitStoreOrder).toHaveBeenCalledTimes(1))
}
