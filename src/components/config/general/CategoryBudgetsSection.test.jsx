import { beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const mocks = vi.hoisted(() => ({
  listCategoryBudgets: vi.fn(),
  updateCategoryBudget: vi.fn(),
  upsertCategoryBudget: vi.fn(),
}))

vi.mock('@/hooks/useSession', () => ({
  useSession: () => ({ session: { user: { id: 'user-1' } } }),
}))
vi.mock('@/context/BusinessContext', () => ({
  useBusiness: () => ({ businessId: 'business-1' }),
}))
vi.mock('@/context/CurrencyContext', () => ({
  useCurrency: () => ({
    businessCurrencies: [{ code: 'CUP' }, { code: 'USD' }, { code: 'EUR' }],
  }),
}))
vi.mock('@/services/finanzas', () => ({
  getFinanceCategories: async () => ({ expense: ['Alimentación'], income: [] }),
}))
vi.mock('@/services/categoryBudgets', () => ({
  currentMonthDate: () => '2026-12-01',
  deleteCategoryBudget: vi.fn(),
  listCategoryBudgets: (...args) => mocks.listCategoryBudgets(...args),
  updateCategoryBudget: (...args) => mocks.updateCategoryBudget(...args),
  upsertCategoryBudget: (...args) => mocks.upsertCategoryBudget(...args),
}))
vi.mock('@/services/notifications', () => ({
  notify: { success: vi.fn(), error: vi.fn() },
  getSupabaseErrorMessage: (error) => error?.message || 'Error',
}))

import { CategoryBudgetsSection } from './CategoryBudgetsSection'

function renderSection() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <CategoryBudgetsSection isOwner />
    </QueryClientProvider>,
  )
}

describe('CategoryBudgetsSection', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    Object.defineProperty(HTMLElement.prototype, 'hasPointerCapture', {
      configurable: true,
      value: () => false,
    })
    Object.defineProperty(HTMLElement.prototype, 'setPointerCapture', {
      configurable: true,
      value: () => {},
    })
    Object.defineProperty(HTMLElement.prototype, 'releasePointerCapture', {
      configurable: true,
      value: () => {},
    })
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: () => {},
    })
    mocks.listCategoryBudgets.mockResolvedValue([
      {
        id: 1,
        category: 'Alimentación',
        currency_code: 'CUP',
        month: '2026-12-01',
        amount: 800,
        is_enabled: true,
      },
      {
        id: 2,
        category: 'Alimentación',
        currency_code: 'USD',
        month: '2026-12-01',
        amount: 50,
        is_enabled: true,
      },
    ])
    mocks.updateCategoryBudget.mockResolvedValue({ id: 1 })
  })

  it('permite editar el límite existente y conserva los límites en otras monedas', async () => {
    const user = userEvent.setup()
    renderSection()

    expect(await screen.findByText(/800 CUP/)).toBeInTheDocument()
    expect(screen.getByText(/50 USD/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', {
      name: 'Editar límite de Alimentación en CUP',
    }))
    const amountInput = screen.getByLabelText('Límite')
    await user.clear(amountInput)
    await user.type(amountInput, '1000')
    await user.click(screen.getByRole('combobox', { name: 'Moneda' }))
    await user.click(screen.getByRole('option', { name: 'EUR' }))
    await user.click(screen.getByRole('combobox', { name: 'Mes' }))
    await user.click(screen.getByRole('option', { name: 'Enero' }))
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }))

    await waitFor(() => {
      expect(mocks.updateCategoryBudget).toHaveBeenCalledWith(1, {
        category: 'Alimentación',
        currencyCode: 'EUR',
        month: '2026-01-01',
        amount: '1000',
        isEnabled: true,
      })
    })
  })
})
