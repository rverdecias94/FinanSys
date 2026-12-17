import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

vi.mock('@/services/store', () => ({ closePosShift: vi.fn() }))
vi.mock('@/services/notifications', () => ({
  notify: { success: vi.fn(), error: vi.fn() },
  getSupabaseErrorMessage: (e) => e.message,
}))

import { closePosShift } from '@/services/store'
import ShiftCloseCard from './ShiftCloseCard'

const totals = [
  { account_id: 1, currency: 'CUP', cash_total: '6000', other_total: '3000' },
  { account_id: 3, currency: 'USD', cash_total: '30', other_total: '0' },
]
const renderCard = (props = {}) => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <ShiftCloseCard totals={totals} date="2026-12-17" since={null} all={false} {...props} />
    </QueryClientProvider>,
  )
}

describe('ShiftCloseCard', () => {
  beforeEach(() => vi.clearAllMocks())

  it('no se muestra si el turno no tiene ventas', () => {
    const { container } = renderCard({ totals: [] })
    expect(container).toBeEmptyDOMElement()
  })

  it('calcula el esperado y la diferencia por moneda; bloquea guardar hasta contar todo', async () => {
    const user = userEvent.setup()
    renderCard()
    const save = screen.getByRole('button', { name: 'Guardar cierre' })
    expect(save).toBeDisabled()
    await user.type(screen.getByLabelText('Fondo inicial (opcional)', { selector: '#open-CUP' }), '1000')
    await user.type(document.getElementById('count-CUP'), '6950')
    expect(screen.getByText(/Faltante/)).toBeInTheDocument()
    expect(save).toBeDisabled() // falta contar USD
    await user.type(document.getElementById('count-USD'), '30')
    expect(screen.getByText('Cuadra')).toBeInTheDocument()
    expect(save).toBeEnabled()
    expect(screen.getByText(/Transferencias del turno/)).toBeInTheDocument() // solo CUP tiene
  })

  it('guarda con fondo y conteo por moneda y muestra el resultado del servidor', async () => {
    const user = userEvent.setup()
    closePosShift.mockResolvedValue({
      expected: { CUP: 7000, USD: 30 }, counted: { CUP: 6950, USD: 30 }, difference: { CUP: -50, USD: 0 },
    })
    renderCard()
    await user.type(document.getElementById('open-CUP'), '1000')
    await user.type(document.getElementById('count-CUP'), '6950')
    await user.type(document.getElementById('count-USD'), '30')
    await user.click(screen.getByRole('button', { name: 'Guardar cierre' }))
    await waitFor(() => expect(closePosShift).toHaveBeenCalledTimes(1))
    const args = closePosShift.mock.calls[0][0]
    expect(args).toMatchObject({
      date: '2026-12-17', since: null, all: false,
      opening: { CUP: 1000, USD: 0 }, counted: { CUP: 6950, USD: 30 },
    })
    expect(typeof args.clientUuid).toBe('string')
    expect(await screen.findByText('Cierre guardado')).toBeInTheDocument()
    expect(screen.getByText(/Faltante/)).toBeInTheDocument()
  })
})
