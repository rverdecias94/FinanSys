import { beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

const mocks = vi.hoisted(() => ({
  getPublicCatalog: vi.fn(),
  submitPublicCatalogOrder: vi.fn(),
}))

vi.mock('@/services/publicCatalog', () => mocks)

import PublicCatalog from './PublicCatalog'

function renderCatalog() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/catalogo/tienda-demo']}>
        <Routes>
          <Route path="/catalogo/:slug" element={<PublicCatalog />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('PublicCatalog', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.getPublicCatalog.mockResolvedValue({
      business_name: 'Tienda Demo',
      products: [{
        id: '18',
        name: 'Agua mineral',
        category: 'Bebidas',
        unit_price: 250,
        currency: 'CUP',
        stock: 3,
        stock_unit: 'unit',
      }],
    })
    mocks.submitPublicCatalogOrder.mockResolvedValue({ order_id: 'order-1', status: 'pending' })
  })

  it('envía una solicitud pública sin crear pago ni venta', async () => {
    const user = userEvent.setup()
    renderCatalog()

    expect(await screen.findByRole('heading', { name: 'Tienda Demo' })).toBeInTheDocument()
    expect(screen.getByText(/3\s+unidades\s+disponibles/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Añadir' }))
    await user.click(screen.getByRole('button', { name: /revisar solicitud/i }))

    await user.type(screen.getByLabelText('Tu nombre'), 'Ana Pérez')
    await user.type(screen.getByLabelText('Teléfono o correo'), '55512345')
    await user.click(screen.getByRole('button', { name: 'Enviar solicitud' }))

    await waitFor(() => {
      expect(mocks.submitPublicCatalogOrder).toHaveBeenCalledWith({
        slug: 'tienda-demo',
        customerName: 'Ana Pérez',
        customerContact: '55512345',
        notes: '',
        items: [{ productId: '18', quantity: 1 }],
      })
    })
    expect(await screen.findByText('Tu solicitud llegó al negocio.')).toBeInTheDocument()
    expect(screen.getByText(/no se realizó ningún cobro ni reserva/i)).toBeInTheDocument()
  })
})
