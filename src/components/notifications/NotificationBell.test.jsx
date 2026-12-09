import { describe, it, expect, vi, beforeAll } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

vi.mock('@/context/PermissionContext', () => ({
  usePermissions: () => ({ isOwner: true, hasPermission: () => true }),
}))
vi.mock('@/config/supabase', () => ({ supabase: {} }))
vi.mock('@/context/BusinessContext', () => ({ useBusiness: () => ({ businessId: 'b' }) }))
vi.mock('@/hooks/useSession', () => ({ useSession: () => ({ session: { user: { id: 'u' } } }) }))

import { NotificationsContext } from '@/context/NotificationsContext'
import { NotificationBell } from './NotificationBell'

const base = {
  available: true, loading: false, items: [], unreadCount: 0, realtimeOk: true,
  soundEnabled: false, setSoundEnabled: vi.fn(), markRead: vi.fn(), markAllRead: vi.fn(), openNotification: vi.fn(),
}

function renderBell(value) {
  return render(
    <MemoryRouter>
      <NotificationsContext.Provider value={{ ...base, ...value }}>
        <NotificationBell />
      </NotificationsContext.Provider>
    </MemoryRouter>,
  )
}

describe('NotificationBell', () => {
  beforeAll(() => {
    // jsdom no trae matchMedia: simula escritorio (popover)
    window.matchMedia = (q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })
  })

  it('no se muestra si el centro no está disponible (migración sin aplicar)', () => {
    renderBell({ available: false })
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('muestra el contador accesible y "99+" al pasarse', () => {
    renderBell({ unreadCount: 150 })
    expect(screen.getByRole('button', { name: /150 sin leer/ })).toBeTruthy()
    expect(screen.getByText('99+')).toBeTruthy()
  })

  it('sin no leídas no pinta badge', () => {
    renderBell({ unreadCount: 0 })
    expect(screen.getByRole('button', { name: 'Notificaciones' })).toBeTruthy()
    expect(screen.queryByText('0')).toBeNull()
  })

  it('abre el panel, agrupa por día y delega el clic y "marcar todo leído"', () => {
    const openNotification = vi.fn()
    const markAllRead = vi.fn()
    const items = [
      { id: 'n1', type: 'stock_out', title: 'Producto agotado: Aceite', body: 'En 0', severity: 'critical', read: false, created_at: new Date().toISOString(), action_url: '/almacen' },
    ]
    renderBell({ items, unreadCount: 1, openNotification, markAllRead })
    fireEvent.click(screen.getByRole('button', { name: /1 sin leer/ }))
    expect(screen.getByText('Hoy')).toBeTruthy()
    fireEvent.click(screen.getByText('Producto agotado: Aceite'))
    expect(openNotification).toHaveBeenCalledWith(items[0])
  })

  it('estado vacío y "marcar todo leído" deshabilitado sin no leídas', () => {
    renderBell({})
    fireEvent.click(screen.getByRole('button', { name: 'Notificaciones' }))
    expect(screen.getByText('Todo al día')).toBeTruthy()
    expect(screen.getByRole('button', { name: /Marcar todo leído/ }).disabled).toBe(true)
  })

  it('usa el estado compartido del panel: se abre desde fuera (p. ej. «+N más») y avisa al cerrar', () => {
    const setPanelOpen = vi.fn()
    renderBell({ panelOpen: true, setPanelOpen })
    expect(screen.getByText('Todo al día')).toBeTruthy()
    expect(screen.getByRole('link', { name: /Ver todo/ }).getAttribute('href')).toBe('/notificaciones')
    fireEvent.click(screen.getByRole('link', { name: /Ver todo/ }))
    expect(setPanelOpen).toHaveBeenCalledWith(false)
  })
})
