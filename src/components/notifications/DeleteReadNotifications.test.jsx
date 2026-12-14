import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const ctx = vi.hoisted(() => ({ value: {} }))
vi.mock('@/context/NotificationsContext', () => ({ useNotifications: () => ctx.value }))

import { DeleteReadNotifications } from './DeleteReadNotifications'

describe('DeleteReadNotifications', () => {
  afterEach(() => cleanup())

  it('no se muestra a un miembro ni cuando no hay leídas', () => {
    ctx.value = { canDeleteRead: false, readCount: 3, deleteRead: vi.fn(), deletingRead: false }
    const { container, rerender } = render(<DeleteReadNotifications />)
    expect(container).toBeEmptyDOMElement()

    ctx.value = { canDeleteRead: true, readCount: 0, deleteRead: vi.fn(), deletingRead: false }
    rerender(<DeleteReadNotifications />)
    expect(container).toBeEmptyDOMElement()
  })

  it('pide confirmación y solo entonces borra', async () => {
    const deleteRead = vi.fn()
    ctx.value = { canDeleteRead: true, readCount: 4, deleteRead, deletingRead: false }
    render(<DeleteReadNotifications />)

    await userEvent.click(screen.getByRole('button', { name: /Borrar leídas \(4\)/ }))
    expect(deleteRead).not.toHaveBeenCalled()
    expect(screen.getByText(/¿Borrar 4 leídas\?/)).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Borrar' }))
    expect(deleteRead).toHaveBeenCalledTimes(1)
  })

  it('cancelar vuelve al botón sin borrar', async () => {
    const deleteRead = vi.fn()
    ctx.value = { canDeleteRead: true, readCount: 1, deleteRead, deletingRead: false }
    render(<DeleteReadNotifications />)

    await userEvent.click(screen.getByRole('button', { name: /Borrar leídas \(1\)/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    expect(deleteRead).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: /Borrar leídas \(1\)/ })).toBeInTheDocument()
  })
})
