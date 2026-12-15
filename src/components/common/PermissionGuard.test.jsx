import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'

let perms = {}
vi.mock('@/context/PermissionContext', () => ({
  usePermissions: () => ({
    hasPermission: (c) => !!perms[c],
    hasAnyPermission: (l) => l.some((c) => perms[c]),
    hasAllPermissions: (l) => l.every((c) => perms[c]),
    loading: false,
    isOwner: false
  })
}))

import { ActionButtons, PermissionGuard } from './PermissionGuard'

describe('ActionButtons', () => {
  beforeEach(() => {
    perms = {}
  })

  it('no pasa action al DOM y muestra el botón con permiso', () => {
    perms['finanzas.edit'] = true
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    render(
      <ActionButtons module="finanzas">
        <button action="edit">Editar</button>
      </ActionButtons>
    )
    const btn = screen.getByRole('button', { name: 'Editar' })
    expect(btn.hasAttribute('action')).toBe(false)
    expect(err).not.toHaveBeenCalled()
    err.mockRestore()
  })

  it('oculta el botón sin permiso', () => {
    render(
      <ActionButtons module="finanzas">
        <button action="edit">Editar</button>
      </ActionButtons>
    )
    expect(screen.queryByRole('button')).toBeNull()
  })
})

describe('PermissionGuard', () => {
  it('oculta sin permiso y deshabilita en modo disable', () => {
    perms = {}
    const { unmount } = render(
      <PermissionGuard permission="finanzas.edit">
        <button>Hola</button>
      </PermissionGuard>
    )
    expect(screen.queryByRole('button')).toBeNull()
    unmount()
    render(
      <PermissionGuard permission="finanzas.edit" mode="disable">
        <button>Hola</button>
      </PermissionGuard>
    )
    expect(screen.getByRole('button').disabled).toBe(true)
  })
})
