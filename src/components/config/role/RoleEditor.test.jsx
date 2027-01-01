import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { RoleEditor } from './RoleEditor'
import { groupPermissionsByModule } from './roleModules'

const PERMISSIONS = [
  { id: 'p1', code: 'dashboard.view', module: 'Dashboard', description: 'Ver panel principal' },
  { id: 'p2', code: 'finanzas.view', module: 'Finanzas', description: 'Ver finanzas' },
  { id: 'p3', code: 'finanzas.create', module: 'Finanzas', description: 'Crear transacciones' },
  { id: 'p4', code: 'notifications.finance', module: 'Notificaciones', description: 'Recibir avisos de dinero' },
  { id: 'p5', code: 'warehouse.view', module: 'Almacén', description: 'Ver almacén' },
]

const CUSTOM_ROLE = {
  id: 'r1', name: 'Contador', description: 'Lleva las cuentas', is_system: false,
  permissions: ['finanzas.view', 'dashboard.view'],
}

function setup(props = {}) {
  const onSave = vi.fn()
  const onCancel = vi.fn()
  const utils = render(
    <RoleEditor permissions={PERMISSIONS} onSave={onSave} onCancel={onCancel} {...props} />,
  )
  return { onSave, onCancel, user: userEvent.setup(), ...utils }
}

const checkbox = (name) => screen.getByRole('checkbox', { name })

describe('RoleEditor · selección de permisos', () => {
  beforeEach(() => vi.clearAllMocks())

  it('agrupa por módulo en el orden del producto y deja Notificaciones al final de los conocidos', () => {
    const order = groupPermissionsByModule(PERMISSIONS).map((m) => m.module)
    expect(order).toEqual(['Dashboard', 'Finanzas', 'Almacén', 'Notificaciones'])
  })

  it('muestra en español los módulos que la base guarda en inglés', () => {
    const labels = groupPermissionsByModule([
      ...PERMISSIONS,
      { id: 'pl', code: 'logs.view', module: 'Logs', description: 'Ver actividad' },
    ]).map((m) => m.label)
    expect(labels).toContain('Panel General')
    expect(labels).toContain('Actividad')
    expect(labels).not.toContain('Dashboard')
    expect(labels).not.toContain('Logs')
  })

  it('cada permiso es un checkbox nativo con su etiqueta', () => {
    setup()
    expect(screen.getAllByRole('checkbox')).toHaveLength(PERMISSIONS.length)
    expect(checkbox('Ver finanzas')).not.toBeChecked()
  })

  it('seleccionado y no seleccionado se distinguen sin depender del color (check visible + estado)', async () => {
    const { user } = setup()
    const card = checkbox('Ver finanzas').closest('label')
    expect(card).toHaveAttribute('data-selected', 'false')
    expect(card.querySelector('svg')).toBeNull() // círculo vacío

    await user.click(checkbox('Ver finanzas'))
    expect(checkbox('Ver finanzas')).toBeChecked()
    expect(card).toHaveAttribute('data-selected', 'true')
    expect(card.querySelector('svg')).not.toBeNull() // check dentro del círculo
    expect(card.className).toMatch(/border-primary/)
    expect(card.className).toMatch(/bg-primary\/10/)
  })

  it('se opera con teclado (Espacio) y muestra el contador «n de M»', async () => {
    const { user } = setup()
    expect(screen.getAllByText(/de 5/).length).toBeGreaterThan(0)
    screen.getByLabelText('Descripción').focus()
    await user.tab() // «Marcar todo» del primer módulo
    await user.tab() // primer permiso
    expect(document.activeElement).toBe(checkbox('Ver panel principal'))
    await user.keyboard(' ')
    expect(checkbox('Ver panel principal')).toBeChecked()
  })

  it('«Marcar todo» / «Desmarcar todo» actúa solo sobre su módulo', async () => {
    const { user } = setup()
    await user.click(screen.getByRole('button', { name: 'Marcar todo en Finanzas' }))
    expect(checkbox('Ver finanzas')).toBeChecked()
    expect(checkbox('Crear transacciones')).toBeChecked()
    expect(checkbox('Ver panel principal')).not.toBeChecked()
    await user.click(screen.getByRole('button', { name: 'Desmarcar todo en Finanzas' }))
    expect(checkbox('Ver finanzas')).not.toBeChecked()
  })
})

describe('RoleEditor · guardado', () => {
  beforeEach(() => vi.clearAllMocks())

  it('nuevo rol: valida el nombre y no guarda vacío', async () => {
    const { user, onSave } = setup()
    await user.click(screen.getAllByRole('button', { name: 'Crear rol' })[0])
    expect(onSave).not.toHaveBeenCalled()
    expect(screen.getByLabelText('Nombre del rol')).toHaveAttribute('aria-invalid', 'true')
  })

  it('nuevo rol: guarda nombre, descripción y permissionIds', async () => {
    const { user, onSave } = setup()
    await user.type(screen.getByLabelText('Nombre del rol'), 'Auxiliar de almacén')
    await user.type(screen.getByLabelText('Descripción'), 'Mueve mercancía')
    await user.click(checkbox('Ver almacén'))
    await user.click(checkbox('Recibir avisos de dinero'))
    await user.click(screen.getAllByRole('button', { name: 'Crear rol' })[0])
    expect(onSave).toHaveBeenCalledWith({
      name: 'Auxiliar de almacén',
      description: 'Mueve mercancía',
      permissionIds: ['p5', 'p4'],
    })
  })

  it('editar: precarga el rol y envía los ids resultantes', async () => {
    const { user, onSave } = setup({ role: CUSTOM_ROLE })
    expect(screen.getByLabelText('Nombre del rol')).toHaveValue('Contador')
    expect(checkbox('Ver finanzas')).toBeChecked()
    expect(checkbox('Crear transacciones')).not.toBeChecked()
    await user.click(checkbox('Crear transacciones'))
    await user.click(screen.getAllByRole('button', { name: 'Guardar cambios' })[0])
    expect(onSave).toHaveBeenCalledWith({
      name: 'Contador',
      description: 'Lleva las cuentas',
      permissionIds: ['p1', 'p2', 'p3'],
    })
  })

  it('con cambios sin guardar, Cancelar pide confirmación; sin cambios, sale directo', async () => {
    const { user, onCancel } = setup({ role: CUSTOM_ROLE })
    await user.click(screen.getAllByRole('button', { name: 'Cancelar' })[0])
    expect(onCancel).toHaveBeenCalledTimes(1)

    await user.click(checkbox('Ver almacén'))
    await user.click(screen.getAllByRole('button', { name: 'Cancelar' })[0])
    expect(onCancel).toHaveBeenCalledTimes(1) // aún no: pregunta primero
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: 'Salir sin guardar' }))
    expect(onCancel).toHaveBeenCalledTimes(2)
  })
})

describe('RoleEditor · rol de sistema (solo lectura)', () => {
  const SYSTEM_ROLE = { ...CUSTOM_ROLE, id: 'r0', name: 'Editor', is_system: true }

  it('muestra los permisos marcados pero bloqueados, sin guardar ni marcar todo', async () => {
    const { user, onSave, onCancel } = setup({ role: SYSTEM_ROLE, readOnly: true })
    expect(screen.getByText('Permisos de Editor')).toBeInTheDocument()
    expect(checkbox('Ver finanzas')).toBeChecked()
    expect(checkbox('Ver finanzas')).toBeDisabled()
    expect(checkbox('Ver almacén')).toBeDisabled()
    expect(screen.getByLabelText('Nombre del rol')).toBeDisabled()
    expect(screen.queryByRole('button', { name: /Guardar|Crear rol|Marcar todo/ })).toBeNull()

    await user.click(checkbox('Ver almacén'))
    expect(checkbox('Ver almacén')).not.toBeChecked()
    expect(onSave).not.toHaveBeenCalled()

    await user.click(screen.getAllByRole('button', { name: 'Volver' })[0])
    expect(onCancel).toHaveBeenCalled()
  })
})
