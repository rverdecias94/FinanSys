import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

const rows = [
  { id: 1, date: '2026-12-01', description: 'Alquiler de salón', category: 'Alquileres', amount: 126000, currency: 'CUP', type: 'income', status: 'pending', paid_amount: 0 },
  { id: 2, date: '2026-12-01', description: 'Pago de custodio', category: 'Servicios', amount: 1500, currency: 'CUP', type: 'expense', status: 'paid', paid_amount: 1500 },
  { id: 3, date: '2026-12-01', description: 'Factura de electricidad', category: 'Impuestos', amount: 6500, currency: 'CUP', type: 'expense', status: 'pending', paid_amount: 0 },
]

const listDrilldownTransactions = vi.fn()
vi.mock('@/services/finanzas', () => ({
  listDrilldownTransactions: (...a) => listDrilldownTransactions(...a),
  DRILLDOWN_MAX_ROWS: 2000,
}))

import { TotalDrilldownDialog } from './TotalDrilldownDialog'

const fmt = (v, c) => `${Number(v).toFixed(2)} ${c}`

function renderDialog(props) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <TotalDrilldownDialog open userId="u" businessId="b" formatCurrency={fmt} filters={{ from: 'a', to: 'b' }} {...props} />
    </QueryClientProvider>,
  )
}

describe('TotalDrilldownDialog', () => {
  beforeEach(() => {
    listDrilldownTransactions.mockReset()
  })

  it('gastos: pide solo gastos con los filtros de la tarjeta y separa pagado / por pagar', async () => {
    listDrilldownTransactions.mockResolvedValue(rows.filter((r) => r.type === 'expense'))
    renderDialog({ kind: 'expense', periodLabel: 'diciembre 2026' })

    expect(await screen.findByText('Detalle de gastos')).toBeInTheDocument()
    expect(listDrilldownTransactions).toHaveBeenCalledWith(expect.objectContaining({ type: 'expense', from: 'a', to: 'b' }))
    const resumen = await screen.findByRole('region', { name: 'Resumen' })
    expect(within(resumen).getByText('− 8000.00 CUP')).toBeInTheDocument()
    expect(within(resumen).getByText('1500.00 CUP')).toBeInTheDocument()
    expect(within(resumen).getByText('6500.00 CUP')).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Por categoría' })).toBeInTheDocument()
  })

  it('filtro «Por pagar» deja solo las pendientes y tocar una fila llama a onView', async () => {
    const user = userEvent.setup()
    const onView = vi.fn()
    listDrilldownTransactions.mockResolvedValue(rows.filter((r) => r.type === 'expense'))
    renderDialog({ kind: 'expense', onView })

    await screen.findByText('Pago de custodio')
    await user.click(screen.getByRole('tab', { name: 'Por pagar' }))
    expect(screen.queryByText('Pago de custodio')).not.toBeInTheDocument()
    await user.click(screen.getByText('Factura de electricidad'))
    expect(onView).toHaveBeenCalledWith(expect.objectContaining({ id: 3 }))
  })

  it('balance neto: muestra ingresos, gastos y lo ya cobrado y pagado', async () => {
    listDrilldownTransactions.mockResolvedValue(rows)
    renderDialog({ kind: 'net' })

    const resumen = await screen.findByRole('region', { name: 'Resumen' })
    expect(listDrilldownTransactions).toHaveBeenCalledWith(expect.objectContaining({ type: undefined }))
    expect(within(resumen).getByText('118000.00 CUP')).toBeInTheDocument()
    expect(within(resumen).getByText('Ya cobrado y pagado: -1500.00 CUP')).toBeInTheDocument()
    // Sin categorías en «Todo»
    expect(screen.queryByRole('region', { name: 'Por categoría' })).not.toBeInTheDocument()
  })
})
