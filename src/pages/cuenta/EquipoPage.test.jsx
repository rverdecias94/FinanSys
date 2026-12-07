import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

vi.mock('@/context/SubscriptionContext', () => ({ useSubscription: vi.fn() }))
vi.mock('@/components/common/PermissionGuard', () => ({ usePermissionCheck: vi.fn() }))
vi.mock('@/components/common/PlanRoleSummary', () => ({ PlanRoleSummary: () => <div>PLAN_ROLE</div> }))
vi.mock('@/components/config/TeamManagement', () => ({ TeamManagement: () => <div>TEAM_MGMT</div> }))
vi.mock('@/components/config/RoleManagement', () => ({ RoleManagement: () => <div>ROLE_MGMT</div> }))
vi.mock('react-router-dom', async () => {
  const React = await import('react')
  return {
    useNavigate: () => vi.fn(),
    // Estado mínimo en memoria para simular ?tab=
    useSearchParams: () => {
      const [params, setParams] = React.useState(new URLSearchParams(globalThis.__EQUIPO_QS__ || ''))
      return [params, setParams]
    },
  }
})

import EquipoPage from './EquipoPage'
import { useSubscription } from '@/context/SubscriptionContext'
import { usePermissionCheck } from '@/components/common/PermissionGuard'

describe('EquipoPage · Roles y acceso', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    globalThis.__EQUIPO_QS__ = ''
    usePermissionCheck.mockReturnValue({
      canView: () => true,
      isOwner: true,
      hasPermission: () => true,
    })
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      configurable: true,
      value: vi.fn().mockImplementation((query) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    })
  })

  it('cuenta free: las secciones Roles y acceso y Plantillas de rol son visibles', () => {
    useSubscription.mockReturnValue({ subscription: { plan_id: 'free' } })
    render(<EquipoPage />)
    expect(screen.getByRole('tab', { name: /Roles y acceso/i })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: /Plantillas de rol/i })).toBeInTheDocument()
  })

  it('con 2 secciones usa grid de una fila (sin wrap)', () => {
    useSubscription.mockReturnValue({ subscription: { plan_id: 'free' } })
    render(<EquipoPage />)
    const tablist = screen.getByRole('tablist')
    expect(tablist.className).toMatch(/\bgrid\b/)
    expect(tablist.className).not.toMatch(/flex-wrap/)
    expect(screen.getByRole('tab', { name: /Roles y acceso/i })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: /Plantillas de rol/i })).toBeInTheDocument()
  })

  it('cuenta free: Roles y acceso muestra pantalla de mejora (no la gestión real)', () => {
    useSubscription.mockReturnValue({ subscription: { plan_id: 'free' } })
    render(<EquipoPage />)
    expect(screen.getByText('Invitar usuarios está en Negocio y Élite')).toBeInTheDocument()
    expect(screen.queryByText('TEAM_MGMT')).toBeNull()
  })

  it('cuenta Negocio: Roles y acceso muestra la gestión real', () => {
    useSubscription.mockReturnValue({ subscription: { plan_id: 'premium' } })
    render(<EquipoPage />)
    expect(screen.getByText('TEAM_MGMT')).toBeInTheDocument()
    expect(screen.queryByText('Invitar usuarios está en Negocio y Élite')).toBeNull()
  })

  it('cuenta Negocio: Plantillas de rol muestra la gestión real al cambiar de sección', async () => {
    const user = userEvent.setup()
    useSubscription.mockReturnValue({ subscription: { plan_id: 'premium' } })
    render(<EquipoPage />)
    await user.click(screen.getByRole('tab', { name: /Plantillas de rol/i }))
    expect(screen.getByText('ROLE_MGMT')).toBeInTheDocument()
  })

  it('?tab=roles abre Plantillas de rol (al volver desde la pantalla de un rol)', () => {
    globalThis.__EQUIPO_QS__ = 'tab=roles'
    useSubscription.mockReturnValue({ subscription: { plan_id: 'premium' } })
    render(<EquipoPage />)
    expect(screen.getByText('ROLE_MGMT')).toBeInTheDocument()
    expect(screen.queryByText('TEAM_MGMT')).toBeNull()
  })
})
