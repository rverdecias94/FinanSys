import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

const state = vi.hoisted(() => ({ owner: true, allowed: null, sysAdmin: false }))
const signOut = vi.hoisted(() => vi.fn())

vi.mock('@/context/PermissionContext', () => ({
  usePermissions: () => ({
    isOwner: state.owner,
    hasPermission: (code) => (state.allowed ? state.allowed.includes(code) : true),
    loading: false,
  }),
}))
vi.mock('@/context/BusinessContext', () => ({ useBusiness: () => ({ isOwner: state.owner }) }))
vi.mock('@/context/SubscriptionContext', () => ({ useSubscription: () => ({ subscription: { plan_id: 'ultra' } }) }))
vi.mock('@/config/supabase', () => ({ supabase: { auth: { signOut } } }))
vi.mock('@/hooks/useSession', () => ({ useSession: () => ({ session: { user: { id: 'u1' } } }) }))
vi.mock('@/services/permissions', () => ({ isSystemAdmin: () => Promise.resolve(state.sysAdmin) }))

import { MobileBottomNav, isMobilePrimaryRoute } from './MobileBottomNav'

function renderNav() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter><MobileBottomNav /></MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('isMobilePrimaryRoute', () => {
  it('reconoce categorías del bottom nav', () => {
    expect(isMobilePrimaryRoute('/')).toBe(true)
    expect(isMobilePrimaryRoute('/finanzas')).toBe(true)
    expect(isMobilePrimaryRoute('/contactos')).toBe(true)
    expect(isMobilePrimaryRoute('/almacen')).toBe(true)
    expect(isMobilePrimaryRoute('/inventario')).toBe(true)
    expect(isMobilePrimaryRoute('/reportes')).toBe(true)
    expect(isMobilePrimaryRoute('/logs')).toBe(true)
    expect(isMobilePrimaryRoute('/cuenta/negocio')).toBe(true)
  })

  it('no marca admin como primario', () => {
    expect(isMobilePrimaryRoute('/admin/planes')).toBe(false)
  })
})

describe('barra inferior: 5 pestañas fijas y etiquetas legibles', () => {
  beforeAll(() => {
    window.matchMedia = (q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })
  })
  beforeEach(() => { state.owner = true; state.allowed = null; state.sysAdmin = false })

  it('titular: Inicio, Dinero, Almacén, Ventas y Cuenta, sin «Más» ni etiquetas de 9px', () => {
    renderNav()
    const nav = screen.getByRole('navigation', { name: 'Navegación principal' })
    const labels = Array.from(nav.querySelectorAll('li span.truncate')).map((n) => n.textContent)
    expect(labels).toEqual(['Inicio', 'Dinero', 'Almacén', 'Ventas', 'Cuenta'])
    expect(screen.queryByRole('button', { name: 'Más opciones' })).toBeNull()
    expect(nav.innerHTML).not.toContain('text-[9px]')
  })

  it('Mostrador a 2 toques: Ventas → Mostrador', async () => {
    const user = userEvent.setup()
    renderNav()
    await user.click(screen.getByRole('button', { name: 'Ventas' }))
    const sheet = await screen.findByRole('navigation', { name: 'Ventas' })
    expect(within(sheet).getByText('Mostrador', { selector: 'span' }).closest('a').getAttribute('href')).toBe('/mostrador')
  })

  it('Notificaciones vive en la hoja de Cuenta', async () => {
    const user = userEvent.setup()
    renderNav()
    await user.click(screen.getByRole('button', { name: 'Cuenta' }))
    const sheet = await screen.findByRole('navigation', { name: 'Cuenta' })
    expect(within(sheet).getByText('Notificaciones', { selector: 'span' }).closest('a').getAttribute('href')).toBe('/notificaciones')
  })

  it('miembro con pocos permisos: solo ve lo suyo y no hay «Más»', () => {
    state.owner = false
    state.allowed = ['finanzas.view']
    renderNav()
    expect(screen.queryByRole('button', { name: 'Más opciones' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Cuenta' })).toBeNull()
    // Sin permisos de cuenta, la pestaña «Cuenta» lleva directa a Dispositivos (no a /cuenta/negocio).
    expect(screen.getByRole('link', { name: 'Cuenta' })).toHaveAttribute('href', '/cuenta/dispositivos')
    expect(screen.getByRole('navigation', { name: 'Navegación principal' })).toBeTruthy()
  })
})

describe('superadmin: Negocios y pagos desde el teléfono', () => {
  beforeAll(() => {
    window.matchMedia = (q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })
  })
  beforeEach(() => { state.owner = true; state.allowed = null })

  it('un superadmin ve «Negocios y pagos» en la hoja de Cuenta y navega a /admin/planes', async () => {
    state.sysAdmin = true
    const user = userEvent.setup()
    renderNav()
    await user.click(screen.getByRole('button', { name: 'Cuenta' }))
    const nav = await screen.findByRole('navigation', { name: 'Cuenta' })
    const row = await within(nav).findByText('Negocios y pagos', { selector: 'span' })
    expect(row.closest('a').getAttribute('href')).toBe('/admin/planes')
  })

  it('un negocio normal no ve esa opción', async () => {
    state.sysAdmin = false
    const user = userEvent.setup()
    renderNav()
    await user.click(screen.getByRole('button', { name: 'Cuenta' }))
    const nav = await screen.findByRole('navigation', { name: 'Cuenta' })
    expect(within(nav).queryByText('Negocios y pagos')).not.toBeInTheDocument()
  })
})
