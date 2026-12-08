import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'

const state = vi.hoisted(() => ({ owner: true, allowed: null }))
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

import { MobileBottomNav, isMobilePrimaryRoute } from './MobileBottomNav'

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

  it('las filas que navegan directo (Tienda, Notificaciones) no llevan flecha; Acceso y Cuenta sí', async () => {
    const user = userEvent.setup()
    render(<MemoryRouter><MobileBottomNav /></MemoryRouter>)
    await user.click(screen.getByRole('button', { name: 'Más opciones' }))
    const nav = await screen.findByRole('navigation', { name: 'Más opciones' })
    const rowOf = (label) => within(nav).getByText(label, { selector: 'span' }).closest('a,button')

    const hasChevron = (row) => row.querySelector('svg.lucide-chevron-right') !== null
    expect(rowOf('Tienda').tagName).toBe('A')
    expect(hasChevron(rowOf('Tienda'))).toBe(false)
    expect(rowOf('Avisos').getAttribute('href')).toBe('/notificaciones')
    expect(hasChevron(rowOf('Avisos'))).toBe(false)
    expect(rowOf('Acceso').tagName).toBe('BUTTON')
    expect(hasChevron(rowOf('Acceso'))).toBe(true)
    expect(hasChevron(rowOf('Cuenta'))).toBe(true)
  })
})

describe('hoja «Más»: cerrar sesión', () => {
  beforeAll(() => {
    window.matchMedia = (q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })
  })
  beforeEach(() => {
    signOut.mockClear()
    state.owner = true
    state.allowed = null
  })

  it('titular: «Cerrar sesión» en «Más» llama a signOut', async () => {
    const user = userEvent.setup()
    render(<MemoryRouter><MobileBottomNav /></MemoryRouter>)
    await user.click(screen.getByRole('button', { name: 'Más opciones' }))
    const nav = await screen.findByRole('navigation', { name: 'Más opciones' })
    await user.click(within(nav).getByRole('button', { name: /Cerrar sesión/i }))
    expect(signOut).toHaveBeenCalledTimes(1)
  })

  it('miembro con pocos permisos: «Más» sigue existiendo y permite cerrar sesión', async () => {
    state.owner = false
    state.allowed = ['finanzas.view']
    const user = userEvent.setup()
    render(<MemoryRouter><MobileBottomNav /></MemoryRouter>)
    await user.click(screen.getByRole('button', { name: 'Más opciones' }))
    const nav = await screen.findByRole('navigation', { name: 'Más opciones' })
    await user.click(within(nav).getByRole('button', { name: /Cerrar sesión/i }))
    expect(signOut).toHaveBeenCalledTimes(1)
  })
})
