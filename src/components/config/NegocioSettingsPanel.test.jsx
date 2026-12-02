import { beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const mocks = vi.hoisted(() => ({
  getBusinessSettings: vi.fn(),
  upsertBusinessSettings: vi.fn(),
}))

vi.mock('@/hooks/useSession', () => ({
  useSession: () => ({ session: { user: { id: 'user-1' } } }),
}))
vi.mock('@/context/BusinessContext', () => ({
  useBusiness: () => ({ businessId: 'business-1', isOwner: true }),
}))
vi.mock('@/services/businessSettings', () => ({
  getBusinessSettings: (...args) => mocks.getBusinessSettings(...args),
  upsertBusinessSettings: (...args) => mocks.upsertBusinessSettings(...args),
  uploadCompanyLogo: vi.fn(),
}))
vi.mock('@/components/config/general/BusinessProfileSection', async () => {
  const PropTypes = (await import('prop-types')).default
  const BusinessProfileSection = ({ company, onCompany }) => (
    <button onClick={() => onCompany({ tradeName: `${company.tradeName} actualizado` })}>
      Cambiar nombre
    </button>
  )
  BusinessProfileSection.propTypes = {
    company: PropTypes.shape({ tradeName: PropTypes.string }).isRequired,
    onCompany: PropTypes.func.isRequired,
  }
  return { BusinessProfileSection }
})
vi.mock('@/components/config/general/PeriodLockSection', () => ({
  PeriodLockSection: () => null,
}))
vi.mock('@/components/config/general/CategoryBudgetsSection', () => ({
  CategoryBudgetsSection: () => null,
}))
vi.mock('@/components/config/PublicCatalogSettingsSection', () => ({
  PublicCatalogSettingsSection: () => null,
}))
vi.mock('@/utils/formSchemas', () => ({
  companySchema: {},
  validateForm: () => ({ success: true, errors: {} }),
}))
vi.mock('@/utils/localeDefaults', () => ({
  getClientDateFormat: () => 'dd/MM/yyyy',
  getClientTimeZone: () => 'America/Havana',
}))
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))

import { NegocioSettingsPanel } from './NegocioSettingsPanel'

const savedSettings = {
  company: {
    email: 'contacto@negocio.test',
    legalName: 'Negocio',
    logoUrl: '',
    phone: '',
    taxId: '',
    tradeName: 'Negocio',
  },
  region: {},
  valuation_method: 'fifo',
  fx: {},
  period: {},
}

function renderPanel() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })

  return render(
    <QueryClientProvider client={queryClient}>
      <NegocioSettingsPanel />
    </QueryClientProvider>,
  )
}

describe('NegocioSettingsPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.getBusinessSettings.mockResolvedValue(savedSettings)
    mocks.upsertBusinessSettings.mockImplementation(async (_userId, _businessId, payload) => ({
      ...savedSettings,
      company: {
        email: payload.company.email,
        legalName: payload.company.legalName,
        logoUrl: payload.company.logoUrl,
        phone: payload.company.phone,
        taxId: payload.company.taxId,
        tradeName: payload.company.tradeName,
      },
    }))
  })

  it('limpia el aviso tras guardar aunque el servidor reordene las claves del perfil', async () => {
    const user = userEvent.setup()
    renderPanel()

    expect(await screen.findByText('Todo está guardado.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Cambiar nombre' }))
    expect(screen.getByText('Hay cambios sin guardar.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Guardar negocio' }))

    await waitFor(() => expect(mocks.upsertBusinessSettings).toHaveBeenCalled())
    expect(await screen.findByText('Todo está guardado.')).toBeInTheDocument()
  })
})
