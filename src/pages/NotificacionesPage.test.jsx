import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router-dom'

const business = { isOwner: true, loading: false }
vi.mock('@/context/BusinessContext', () => ({ useBusiness: () => business }))
vi.mock('@/components/config/NotificationPreferencesPanel', () => ({
  NotificationPreferencesPanel: () => <div>PREFS_PANEL</div>,
}))
vi.mock('@/components/notifications/NotificationItem', () => ({
  NotificationItem: ({ n }) => <li>{n.title}</li>,
}))

import { NotificationsContext } from '@/context/NotificationsContext'
import NotificacionesPage from './NotificacionesPage'

const base = {
  available: true, canReceive: true, loading: false, items: [], unreadCount: 0, realtimeOk: true,
  soundEnabled: false, setSoundEnabled: vi.fn(), markRead: vi.fn(), markAllRead: vi.fn(), openNotification: vi.fn(),
}
const now = new Date().toISOString()
const ITEMS = [
  { id: 'a', title: 'Pedido nuevo', read: false, created_at: now },
  { id: 'b', title: 'Stock bajo: Aceite', read: true, created_at: now },
]

function Where() {
  const loc = useLocation()
  return <p data-testid="where">{loc.pathname + loc.search}</p>
}

function renderPage(value = {}, path = '/notificaciones') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <NotificationsContext.Provider value={{ ...base, ...value }}>
        <NotificacionesPage />
        <Where />
      </NotificationsContext.Provider>
    </MemoryRouter>,
  )
}

describe('NotificacionesPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    business.isOwner = true
    window.matchMedia = (q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })
  })

  it('titular: Bandeja agrupada por día y filtro Sin leer', async () => {
    const user = userEvent.setup()
    renderPage({ items: ITEMS, unreadCount: 1 })
    expect(screen.getByText('Hoy')).toBeInTheDocument()
    expect(screen.getByText('Pedido nuevo')).toBeInTheDocument()
    expect(screen.getByText('Stock bajo: Aceite')).toBeInTheDocument()
    await user.click(screen.getByRole('radio', { name: /Sin leer/ }))
    expect(screen.getByText('Pedido nuevo')).toBeInTheDocument()
    expect(screen.queryByText('Stock bajo: Aceite')).toBeNull()
  })

  it('«Marcar todo leído» llama al contexto y se desactiva sin no leídas', async () => {
    const user = userEvent.setup()
    const markAllRead = vi.fn()
    renderPage({ items: ITEMS, unreadCount: 1, markAllRead })
    await user.click(screen.getByRole('button', { name: /Marcar todo leído/ }))
    expect(markAllRead).toHaveBeenCalled()
  })

  it('bandeja vacía invita a esperar avisos', () => {
    renderPage()
    expect(screen.getByText('Todo al día')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Marcar todo leído/ })).toBeDisabled()
  })

  it('titular: pestaña Preferencias y ?tab=preferencias', async () => {
    const user = userEvent.setup()
    renderPage()
    await user.click(screen.getByRole('tab', { name: /Preferencias/ }))
    expect(screen.getByText('PREFS_PANEL')).toBeInTheDocument()
    expect(screen.getByTestId('where').textContent).toBe('/notificaciones?tab=preferencias')
  })

  it('abre directamente en Preferencias con ?tab=preferencias', () => {
    renderPage({}, '/notificaciones?tab=preferencias')
    expect(screen.getByText('PREFS_PANEL')).toBeInTheDocument()
  })

  it('miembro: solo bandeja, sin pestañas ni preferencias aunque pida ?tab=preferencias', () => {
    business.isOwner = false
    renderPage({ items: ITEMS }, '/notificaciones?tab=preferencias')
    expect(screen.getByText('Pedido nuevo')).toBeInTheDocument()
    expect(screen.queryByText('PREFS_PANEL')).toBeNull()
    expect(screen.queryByRole('tab', { name: /Preferencias/ })).toBeNull()
  })

  it('miembro sin permisos notifications.*: acceso restringido', () => {
    business.isOwner = false
    renderPage({ canReceive: false, available: false })
    expect(screen.getByText('Acceso restringido')).toBeInTheDocument()
  })
})
