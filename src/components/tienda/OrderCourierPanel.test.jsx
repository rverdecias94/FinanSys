import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/services/store', () => ({
  listOrderCourierMoves: vi.fn(),
  listStoreAccounts: vi.fn(),
  registerOrderCourierIn: vi.fn(),
  payOrderCourier: vi.fn(),
}))
vi.mock('@/services/notifications', () => ({
  notify: { success: vi.fn(), error: vi.fn() },
  getSupabaseErrorMessage: (e) => e.message,
}))

import * as store from '@/services/store'
import OrderCourierPanel from './OrderCourierPanel'

const renderPanel = (order) => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <OrderCourierPanel order={order} businessId="b1" />
    </QueryClientProvider>,
  )
}
const shipped = { id: 'o1', status: 'accepted', delivery_method: 'shipping', shipping_fee: 500, shipping_currency: 'CUP' }

describe('OrderCourierPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    store.listOrderCourierMoves.mockResolvedValue([])
    store.listStoreAccounts.mockResolvedValue([
      { id: 9, name: 'Efectivo USD', currency_code: 'USD' },
      { id: 7, name: 'Efectivo CUP', currency_code: 'CUP' },
    ])
    store.registerOrderCourierIn.mockResolvedValue({ idempotent: false })
  })

  it('no aparece si el pedido no es de envío o no está aceptado', () => {
    const a = renderPanel({ ...shipped, delivery_method: 'pickup' })
    expect(a.container).toBeEmptyDOMElement()
    const b = renderPanel({ ...shipped, status: 'pending' })
    expect(b.container).toBeEmptyDOMElement()
    expect(store.listOrderCourierMoves).not.toHaveBeenCalled()
  })

  it('registra la mensajería cobrada con el monto sugerido y la caja elegida', async () => {
    const user = userEvent.setup()
    renderPanel(shipped)
    await user.click(await screen.findByRole('button', { name: 'Registrar mensajería' }))
    expect(screen.getByLabelText('Monto')).toHaveValue('500')
    const confirm = screen.getByRole('button', { name: 'Registrar cobro' })
    expect(confirm).toBeDisabled() // sin caja
    // la caja de la moneda de la tarifa (CUP) sale primero
    const options = await screen.findAllByRole('option')
    expect(options.map((o) => o.textContent)).toEqual(['Elige una caja…', 'Efectivo CUP · CUP', 'Efectivo USD · USD'])
    await user.selectOptions(screen.getByLabelText('Caja'), '7')
    await user.click(confirm)
    await waitFor(() => expect(store.registerOrderCourierIn).toHaveBeenCalledWith({ orderId: 'o1', amount: 500, accountId: 7 }))
  })

  it('muestra lo ya registrado y deja pagar al mensajero', async () => {
    store.listOrderCourierMoves.mockResolvedValue([{ id: 1, type: 'income', amount: '500.00', currency: 'CUP', account_id: 7 }])
    renderPanel(shipped)
    expect(await screen.findByText(/500/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Registrar mensajería' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Pagar al mensajero' })).toBeInTheDocument()
  })

  it('rechaza un monto inválido', async () => {
    const user = userEvent.setup()
    renderPanel(shipped)
    await user.click(await screen.findByRole('button', { name: 'Registrar mensajería' }))
    await user.clear(screen.getByLabelText('Monto'))
    await user.type(screen.getByLabelText('Monto'), '0')
    expect(screen.getByText(/mayor que cero/)).toBeInTheDocument()
  })
})
