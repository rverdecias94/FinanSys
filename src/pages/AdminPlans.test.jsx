import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

// La pestaña es lo único que se prueba: el resto de tarjetas y tablas se sustituyen.
vi.mock('@/services/planRequests', () => ({}))
vi.mock('@/services/adminBusinesses', () => ({}))
vi.mock('@/services/adminUsers', () => ({}))
vi.mock('@/components/admin/PlanRequestsTable', () => ({ PlanRequestsTable: () => null }))
vi.mock('@/components/admin/PlanRequestDetailsDialog', () => ({ PlanRequestDetailsDialog: () => null }))
vi.mock('@/components/admin/ApprovePlanRequestDialog', () => ({ ApprovePlanRequestDialog: () => null }))
vi.mock('@/components/admin/RejectPlanRequestDialog', () => ({ RejectPlanRequestDialog: () => null }))
vi.mock('@/components/admin/AdminSetBusinessPlanCard', () => ({ AdminSetBusinessPlanCard: () => null }))
vi.mock('@/components/admin/BusinessesTable', () => ({ BusinessesTable: () => null }))
vi.mock('@/components/admin/BusinessDetailDialog', () => ({ BusinessDetailDialog: () => null }))
vi.mock('@/components/admin/SetPaymentDateDialog', () => ({ SetPaymentDateDialog: () => null }))
vi.mock('@/components/admin/RecordPaymentDialog', () => ({ RecordPaymentDialog: () => null }))
vi.mock('@/components/admin/ConfirmDeleteUserDialog', () => ({ ConfirmDeleteUserDialog: () => null }))
vi.mock('@/components/admin/TeamMembersTable', () => ({ TeamMembersTable: () => null }))
vi.mock('@/components/admin/BillingConfigCard', () => ({ BillingConfigCard: () => null }))
vi.mock('@/components/admin/AdminPushCard', () => ({ AdminPushCard: () => null }))
vi.mock('@/components/admin/BusinessMetricsPanel', () => ({ BusinessMetricsPanel: () => null }))
vi.mock('@/components/admin/SessionSecurityPanel', () => ({ SessionSecurityPanel: () => <p>panel-sesiones</p> }))

import AdminPlans from './AdminPlans'

const renderAt = (url) => render(
  <QueryClientProvider client={new QueryClient()}>
    <MemoryRouter initialEntries={[url]}><AdminPlans /></MemoryRouter>
  </QueryClientProvider>
)

describe('AdminPlans · Sesiones y seguridad', () => {
  it('?tab=seguridad abre el panel', () => {
    renderAt('/admin/planes?tab=seguridad')
    expect(screen.getByText('panel-sesiones')).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Sesiones y seguridad' })).toHaveAttribute('aria-selected', 'true')
  })

  it('se llega pulsando la pestaña y no se monta antes', async () => {
    renderAt('/admin/planes')
    expect(screen.queryByText('panel-sesiones')).toBeNull()
    await userEvent.setup().click(screen.getByRole('tab', { name: 'Sesiones y seguridad' }))
    expect(screen.getByText('panel-sesiones')).toBeInTheDocument()
  })
})
