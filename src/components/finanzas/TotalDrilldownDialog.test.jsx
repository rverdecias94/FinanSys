import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

const listDrilldownTransactions = vi.fn()
vi.mock('@/services/finanzas', () => ({
  listDrilldownTransactions: (...args) => listDrilldownTransactions(...args),
}))

import { TotalDrilldownDialog } from './TotalDrilldownDialog'

const formatCurrency = (value, currency) => `${Number(value).toFixed(2)} ${currency}`

function renderDialog(props = {}) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })

  return render(
    <QueryClientProvider client={queryClient}>
      <TotalDrilldownDialog
        open
        onOpenChange={vi.fn()}
        userId="user-1"
        businessId="business-1"
        formatCurrency={formatCurrency}
        filters={{ from: '2026-12-01', to: '2026-12-31' }}
        {...props}
      />
    </QueryClientProvider>,
  )
}

describe('TotalDrilldownDialog', () => {
  beforeEach(() => {
    listDrilldownTransactions.mockReset()
  })

  it('uses the full result set for totals while revealing rows 20 at a time', async () => {
    const rows = Array.from({ length: 2105 }, (_, index) => ({
      id: index + 1,
      date: '2026-12-02',
      description: `Ingreso ${index + 1}`,
      category: 'Ventas',
      amount: 1,
      currency: 'CUP',
      type: 'income',
      status: 'paid',
      paid_amount: 1,
    }))
    listDrilldownTransactions.mockResolvedValue(rows)
    const user = userEvent.setup()

    renderDialog({ kind: 'income' })

    const summary = await screen.findByRole('region', { name: 'Resumen' })
    expect(within(summary).getByText('+ 2105.00 CUP')).toBeInTheDocument()
    expect(await screen.findByText('Mostrando 20 de 2105')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Ver más' }))
    expect(screen.getByText('Mostrando 40 de 2105')).toBeInTheDocument()
  })

  it('passes complete transaction data to the readonly viewer', async () => {
    const transaction = {
      id: 8,
      date: '2026-12-02',
      description: 'Venta con comprobante',
      category: 'Ventas',
      amount: 110,
      currency: 'CUP',
      type: 'income',
      status: 'paid',
      paid_amount: 110,
      contact_id: 3,
      account_id: 4,
      details: { payment_method: 'Efectivo', attachments: ['receipt.png'] },
      tax_rate: 10,
      tax_amount: 10,
      document_folio: 'REC-8',
      external_ref: 'INV-8',
    }
    const onView = vi.fn()
    const user = userEvent.setup()
    listDrilldownTransactions.mockResolvedValue([transaction])

    renderDialog({ kind: 'income', onView })

    await user.click(await screen.findByText('Venta con comprobante'))

    expect(onView).toHaveBeenCalledWith(expect.objectContaining({
      details: transaction.details,
      account_id: 4,
      tax_rate: 10,
      tax_amount: 10,
      document_folio: 'REC-8',
      external_ref: 'INV-8',
    }))
  })

  it('requests all transaction types for net balance and forwards active filters', async () => {
    listDrilldownTransactions.mockResolvedValue([
      { id: 1, type: 'income', amount: 10, currency: 'USD', status: 'paid' },
      { id: 2, type: 'expense', amount: 2, currency: 'USD', status: 'paid' },
    ])

    renderDialog({ kind: 'net' })

    const summary = await screen.findByRole('region', { name: 'Resumen' })
    expect(within(summary).getByText('+ 10.00 USD')).toBeInTheDocument()
    expect(listDrilldownTransactions).toHaveBeenCalledWith(expect.objectContaining({
      type: undefined,
      from: '2026-12-01',
      to: '2026-12-31',
      userId: 'user-1',
      businessId: 'business-1',
    }))
  })
})
