import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { getStore } from '@/services/store'
import { rememberOrder } from '@/utils/myOrders'
import Tienda from './Tienda'

vi.mock('@/services/store', () => ({ getStore: vi.fn(), submitStoreOrder: vi.fn(), uploadPaymentProof: vi.fn() }))

function renderStore() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/tienda/cafe-ana']}>
        <Routes><Route path="/tienda/:slug" element={<Tienda />} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

// get_store devuelve null si la tienda no existe, está oculta o el negocio ya no la tiene en su plan.
describe('Tienda cerrada', () => {
  beforeEach(() => { localStorage.clear(); getStore.mockResolvedValue(null) })
  afterEach(() => localStorage.clear())

  it('avisa con claridad y no menciona el plan del negocio', async () => {
    const { container } = renderStore()
    expect(await screen.findByRole('heading', { name: 'Esta tienda no está disponible' })).toBeInTheDocument()
    expect(container.textContent).not.toMatch(/plan|élite|negocio|suscrip|pago/i)
    expect(screen.queryByRole('link', { name: 'Ver mis pedidos' })).toBeNull()
  })

  it('quien ya hizo un pedido puede seguir viéndolo', async () => {
    rememberOrder('cafe-ana', { token: 'a'.repeat(24), orderNumber: 3, createdAt: new Date().toISOString() })
    renderStore()
    expect(await screen.findByRole('link', { name: 'Ver mis pedidos' }))
      .toHaveAttribute('href', '/tienda/cafe-ana/mis-pedidos')
  })
})
