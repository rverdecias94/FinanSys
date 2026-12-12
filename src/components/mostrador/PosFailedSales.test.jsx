import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import PosFailedSales from './PosFailedSales'
import { addFailedPosSale, getFailedPosSales, reloadFailedPosSales } from '@/offline/posFailedSales'

const retryMock = vi.fn()
vi.mock('@/offline/posFailedRetry', () => ({ retryFailedPosSale: (...a) => retryMock(...a) }))
vi.mock('@/services/notifications', () => ({
  notify: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
  getSupabaseErrorMessage: (e) => e?.message || 'error',
}))

const VARS = {
  clientUuid: 'aaaa1111-1111-4111-8111-111111111111',
  summary: '2 × Refresco (10.00 USD)',
  ticket: {
    lines: [{ name: 'Refresco', quantity: 2, unit_price: 5, currency: 'USD', amount: 10 }],
    totals: [{ currency: 'USD', amount: 10 }],
  },
}
const renderIt = (online = true) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PosFailedSales online={online} />
    </QueryClientProvider>,
  )

describe('PosFailedSales', () => {
  beforeEach(() => {
    localStorage.clear()
    reloadFailedPosSales()
    retryMock.mockReset()
  })

  it('sin fallidas no pinta nada', () => {
    const { container } = renderIt()
    expect(container).toBeEmptyDOMElement()
  })

  it('muestra el contador y, al abrir, motivo, líneas, total y uuid', () => {
    addFailedPosSale(VARS, 'Stock insuficiente de Refresco')
    renderIt()
    expect(screen.getByText('1 venta con error')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /1 venta con error/ }))
    expect(screen.getByText('Stock insuficiente de Refresco')).toBeInTheDocument()
    expect(screen.getByText('2 × Refresco')).toBeInTheDocument()
    expect(screen.getByText(VARS.clientUuid)).toBeInTheDocument()
  })

  it('«Reintentar» llama con el mismo uuid; sin conexión está deshabilitado', async () => {
    addFailedPosSale(VARS, 'Stock insuficiente')
    retryMock.mockResolvedValue({})
    const { unmount } = renderIt(true)
    fireEvent.click(screen.getByRole('button', { name: /con error/ }))
    fireEvent.click(screen.getByRole('button', { name: /Reintentar/ }))
    await waitFor(() => expect(retryMock).toHaveBeenCalledWith(expect.anything(), VARS.clientUuid))
    unmount()
    renderIt(false)
    fireEvent.click(screen.getByRole('button', { name: /con error/ }))
    expect(screen.getByRole('button', { name: /Reintentar/ })).toBeDisabled()
  })

  it('«Descartar» pide confirmación y solo entonces la quita', () => {
    addFailedPosSale(VARS, 'Stock insuficiente')
    renderIt()
    fireEvent.click(screen.getByRole('button', { name: /con error/ }))
    fireEvent.click(screen.getByRole('button', { name: /Descartar/ }))
    expect(getFailedPosSales()).toHaveLength(1) // aún no
    expect(screen.getByText('¿Descartar esta venta?')).toBeInTheDocument()
    const confirm = screen.getAllByRole('button', { name: 'Descartar' }).at(-1)
    fireEvent.click(confirm)
    expect(getFailedPosSales()).toHaveLength(0)
  })
})
