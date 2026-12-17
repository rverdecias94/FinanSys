import { describe, it, expect, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AccountBalancesCard } from './AccountBalancesCard'

const rows = [
  { id: 1, name: 'Caja Principal CUP', type: 'cash', currency_code: 'CUP', balance: 1000, box_group: 'Caja Principal' },
  { id: 2, name: 'Caja Principal USD', type: 'cash', currency_code: 'USD', balance: 20, box_group: 'Caja Principal' },
  { id: 3, name: 'Efectivo MLC', type: 'cash', currency_code: 'MLC', balance: 7, box_group: null },
]

vi.mock('@/services/accounts', () => ({
  listAccountBalancesWithTransfers: vi.fn(async () => rows),
  listAccountTransfers: vi.fn(async () => []),
  voidAccountTransfer: vi.fn(),
}))
vi.mock('@/context/CurrencyContext', () => ({
  useCurrency: () => ({ formatCurrency: (n, c) => `${n} ${c}` }),
}))
vi.mock('./TransferModal', () => ({ TransferModal: () => null }))

describe('AccountBalancesCard agrupada', () => {
  it('muestra una tarjeta con chips por moneda y deja la cuenta suelta aparte', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={qc}>
        <AccountBalancesCard userId="u" businessId="b" />
      </QueryClientProvider>,
    )
    const title = await screen.findByText('Caja Principal')
    const card = title.closest('li')
    expect(within(card).getByText('2 cuentas')).toBeTruthy()
    expect(within(card).getByText('CUP')).toBeTruthy()
    expect(within(card).getByText('USD')).toBeTruthy()
    expect(within(card).getByText('+1000 CUP')).toBeTruthy()
    expect(within(card).getByText('+20 USD')).toBeTruthy()
    // la suelta sigue como fila propia, sin mezclarse con el grupo
    expect(screen.getByText('Efectivo MLC').closest('li')).not.toBe(card)
  })
})
