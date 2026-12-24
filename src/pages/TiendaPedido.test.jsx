import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

const getStoreOrder = vi.hoisted(() => vi.fn())
vi.mock('@/services/store', () => ({ getStoreOrder }))
vi.mock('@/services/notifications', () => ({ notify: { success: vi.fn(), error: vi.fn() } }))

import TiendaPedido, { TiendaMisPedidos } from './TiendaPedido'
import { myOrdersKey, rememberOrder } from '@/utils/myOrders'

const TOKEN = 'abcdefghijklmnopqrstuvwx'
const ORDER = {
  store: { name: 'Panadería Sol', slug: 'sol', whatsapp: '+53 5555 5555', color: '#006c4e' },
  order_number: 12,
  status: 'accepted',
  created_at: '2026-12-20T15:00:00Z',
  delivery_method: 'shipping',
  delivery_zone_label: 'Plaza — Vedado',
  shipping_fee: 100,
  shipping_currency: 'CUP',
  payments: [],
  items: [{ name: 'Pan', quantity: 2, unit_price: 50, currency: 'CUP', stock_unit: 'unit' }],
}

function renderAt(url) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route path="/tienda/:slug/pedido/:token" element={<TiendaPedido />} />
          <Route path="/tienda/:slug/mis-pedidos" element={<TiendaMisPedidos />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('TiendaPedido (seguimiento sin cuenta)', () => {
  beforeEach(() => { getStoreOrder.mockReset(); localStorage.clear() })

  it('muestra número, estado, productos y total, y guarda el pedido en «Mis pedidos»', async () => {
    getStoreOrder.mockResolvedValue(ORDER)
    renderAt(`/tienda/sol/pedido/${TOKEN}`)
    expect(await screen.findByText('#12')).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('Aceptado')
    expect(screen.getByLabelText('Detalle del pedido')).toHaveTextContent(/Pan × 2/)
    expect(screen.getByText('Total').parentElement).toHaveTextContent('200')
    expect(screen.getByRole('link', { name: /Escribir al negocio/ })).toHaveAttribute('href', expect.stringContaining('wa.me/5355555555'))
    expect(getStoreOrder).toHaveBeenCalledWith(TOKEN)
    expect(JSON.parse(localStorage.getItem(myOrdersKey('sol')))[0].token).toBe(TOKEN)
  })

  it('código inexistente: «No encontramos este pedido»', async () => {
    getStoreOrder.mockResolvedValue(null)
    renderAt(`/tienda/sol/pedido/${TOKEN}`)
    expect(await screen.findByText('No encontramos este pedido')).toBeInTheDocument()
  })

  it('código con formato inválido: no consulta la base', () => {
    renderAt('/tienda/sol/pedido/malo')
    expect(screen.getByText('No encontramos este pedido')).toBeInTheDocument()
    expect(getStoreOrder).not.toHaveBeenCalled()
  })

  it('Mis pedidos lista los guardados y olvida los que ya no existen', async () => {
    const other = 'zyxwvutsrqponmlkjihgfedc'
    rememberOrder('sol', { token: other })
    rememberOrder('sol', { token: TOKEN })
    getStoreOrder.mockImplementation(async (t) => (t === TOKEN ? ORDER : null))
    renderAt('/tienda/sol/mis-pedidos')
    expect(await screen.findByText('Pedido #12')).toBeInTheDocument()
    await vi.waitFor(() => {
      expect(JSON.parse(localStorage.getItem(myOrdersKey('sol'))).map((o) => o.token)).toEqual([TOKEN])
    })
  })
})
