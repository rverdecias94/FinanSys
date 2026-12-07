import { describe, it, expect, vi, beforeAll } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'

vi.mock('@/context/PermissionContext', () => ({
  usePermissions: () => ({ isOwner: true, hasPermission: () => true, loading: false }),
}))
vi.mock('@/context/BusinessContext', () => ({ useBusiness: () => ({ isOwner: true }) }))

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
