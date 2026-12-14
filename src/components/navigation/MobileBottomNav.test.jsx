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

describe('hoja «Más»: flecha solo donde hay sub-menú', () => {
  beforeAll(() => {
    window.matchMedia = (q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })
  })

  it('las filas que navegan directo (Notificaciones) no llevan flecha; Tienda (Sitio Web + Mostrador), Acceso y Cuenta sí', async () => {
    const user = userEvent.setup()
    renderNav()
    await user.click(screen.getByRole('button', { name: 'Más opciones' }))
    const nav = await screen.findByRole('navigation', { name: 'Más opciones' })
    const rowOf = (label) => within(nav).getByText(label, { selector: 'span' }).closest('a,button')

    const hasChevron = (row) => row.querySelector('svg.lucide-chevron-right') !== null
    expect(rowOf('Tienda').tagName).toBe('BUTTON')
    expect(hasChevron(rowOf('Tienda'))).toBe(true)
    expect(rowOf('Avisos').getAttribute('href')).toBe('/notificaciones')
    expect(hasChevron(rowOf('Avisos'))).toBe(false)
    expect(rowOf('Acceso').tagName).toBe('BUTTON')
    expect(hasChevron(rowOf('Acceso'))).toBe(true)
    expect(hasChevron(rowOf('Cuenta'))).toBe(true)
  })
})

describe('botón «Más»: solo con categorías excedentes, sin cerrar sesión', () => {
  beforeAll(() => {
    window.matchMedia = (q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })
  })
  beforeEach(() => {
    signOut.mockClear()
    state.owner = true
    state.allowed = null
  })

  it('titular: «Más» existe (sobran categorías) y su hoja ya no trae «Cerrar sesión»', async () => {
    const user = userEvent.setup()
    renderNav()
    await user.click(screen.getByRole('button', { name: 'Más opciones' }))
    const nav = await screen.findByRole('navigation', { name: 'Más opciones' })
    expect(within(nav).queryByRole('button', { name: /Cerrar sesión/i })).toBeNull()
    expect(signOut).not.toHaveBeenCalled()
  })

  it('miembro con pocos permisos: no sobran categorías, así que «Más» no se muestra', () => {
    state.owner = false
    state.allowed = ['finanzas.view']
    renderNav()
    expect(screen.queryByRole('button', { name: 'Más opciones' })).toBeNull()
    expect(screen.getByRole('navigation', { name: 'Navegación principal' })).toBeTruthy()
  })
})

describe('superadmin: Negocios y pagos desde el teléfono', () => {
  beforeAll(() => {
    window.matchMedia = (q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })
  })
  beforeEach(() => { state.owner = true; state.allowed = null })

  it('un superadmin ve «Negocios y pagos» en la hoja «Más» y navega a /admin/planes', async () => {
    state.sysAdmin = true
    const user = userEvent.setup()
    renderNav()
    await user.click(screen.getByRole('button', { name: 'Más opciones' }))
    const nav = await screen.findByRole('navigation', { name: 'Más opciones' })
    const row = await within(nav).findByText('Negocios y pagos', { selector: 'span' })
    expect(row.closest('a').getAttribute('href')).toBe('/admin/planes')
  })

  it('un negocio normal no ve esa opción', async () => {
    state.sysAdmin = false
    const user = userEvent.setup()
    renderNav()
    await user.click(screen.getByRole('button', { name: 'Más opciones' }))
    const nav = await screen.findByRole('navigation', { name: 'Más opciones' })
    expect(within(nav).queryByText('Negocios y pagos')).not.toBeInTheDocument()
  })
})
