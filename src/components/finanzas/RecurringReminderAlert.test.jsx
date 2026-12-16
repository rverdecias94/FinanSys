import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, within, act } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { RecurringReminderAlert } from './RecurringReminderAlert'
import { REMINDERS_REOPEN_EVENT } from '@/utils/reminderSchedule'

const mk = (n) => ({
  id: `r${n}`,
  recurring_id: `t${n}`,
  state: 'pending',
  due_date: '2026-12-07',
  recurring: { description: `Pago ${n}`, amount: 100 * n, currency: 'CUP', contact: { name: `Proveedor ${n}` } },
})

function setup(props = {}) {
  const handlers = {
    handleRegister: vi.fn(async () => {}),
    handleSnooze: vi.fn(async () => {}),
    handlePostpone: vi.fn(async () => {}),
  }
  const utils = render(
    <RecurringReminderAlert queue={[mk(1)]} centerAvailable onOpenCenter={vi.fn()} {...handlers} {...props} />,
  )
  return { ...utils, ...handlers }
}

describe('RecurringReminderAlert (no bloqueante)', () => {
  it('no es un diálogo modal: no usa role=dialog y deja el resto de la app accesible', () => {
    setup()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByRole('region', { name: 'Recordatorios de pago' })).toBeTruthy()
    // El contenedor no captura el puntero fuera de las tarjetas.
    expect(screen.getByRole('region').className).toContain('pointer-events-none')
  })

  it('sin recordatorios no pinta nada', () => {
    const { container } = setup({ queue: [] })
    expect(container.firstChild).toBeNull()
  })

  it('apila hasta 3 tarjetas y resume el resto como «+N más» que abre la campana', async () => {
    const onOpenCenter = vi.fn()
    setup({ queue: [1, 2, 3, 4, 5].map(mk), onOpenCenter })
    const region = screen.getByRole('region', { name: 'Recordatorios de pago' })
    expect(within(region).getAllByRole('button', { name: /Registrar movimiento/ })).toHaveLength(3)
    expect(screen.queryByText('Pago 4')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: /\+2 más/ }))
    expect(onOpenCenter).toHaveBeenCalledTimes(1)
  })

  it('mantiene las 3 acciones: registrar, aplazar (hora) y posponer (día)', async () => {
    const user = userEvent.setup()
    const { handleRegister, handleSnooze, handlePostpone } = setup()

    await user.click(screen.getByRole('button', { name: 'Registrar movimiento' }))
    expect(handleRegister).toHaveBeenCalledWith('r1', 't1')

    await user.click(screen.getByRole('button', { name: 'Aplazar recordatorio' }))
    fireEvent.change(screen.getByLabelText(/qué hora/i), { target: { value: '23:30' } })
    await user.click(screen.getByRole('button', { name: 'Aplazar' }))
    expect(handleSnooze).toHaveBeenCalledTimes(1)
    expect(handleSnooze.mock.calls[0][0]).toBe('r1')
    expect(handleSnooze.mock.calls[0][1]).toMatch(/Z$/) // instante ISO con zona, no hora ambigua

    await user.click(screen.getByRole('button', { name: 'Volver' }))
    await user.click(screen.getByRole('button', { name: 'Posponer a otro día del mes' }))
    const day = screen.getByLabelText(/qué día/i)
    const target = day.getAttribute('max')
    fireEvent.change(day, { target: { value: target } })
    await user.click(screen.getByRole('button', { name: 'Posponer' }))
    expect(handlePostpone).toHaveBeenCalledWith('r1', target)
  })

  it('«Minimizar» oculta la tarjeta sin resolverla y el evento de la campana la vuelve a mostrar', async () => {
    const user = userEvent.setup()
    const { handleRegister, handleSnooze, handlePostpone } = setup()
    await user.click(screen.getByRole('button', { name: 'Minimizar recordatorio' }))
    expect(screen.queryByRole('region')).toBeNull()
    expect(handleRegister).not.toHaveBeenCalled()
    expect(handleSnooze).not.toHaveBeenCalled()
    expect(handlePostpone).not.toHaveBeenCalled()

    act(() => {
      window.dispatchEvent(new Event(REMINDERS_REOPEN_EVENT))
    })
    expect(screen.getByRole('region', { name: 'Recordatorios de pago' })).toBeTruthy()
  })

  it('un recordatorio nuevo aparece aunque otro esté minimizado; uno aplazado que vuelve también', async () => {
    const user = userEvent.setup()
    const props = { handleRegister: vi.fn(), handleSnooze: vi.fn(), handlePostpone: vi.fn(), centerAvailable: true }
    const { rerender } = render(<RecurringReminderAlert queue={[mk(1)]} {...props} />)
    await user.click(screen.getByRole('button', { name: 'Minimizar recordatorio' }))
    expect(screen.queryByRole('region')).toBeNull()

    rerender(<RecurringReminderAlert queue={[mk(1), mk(2)]} {...props} />)
    expect(screen.queryByText('Pago 1')).toBeNull()
    expect(screen.getByText('Pago 2')).toBeTruthy()

    // r1 vuelve tras un aplazamiento: cambia su snooze_until → es otro aviso.
    rerender(<RecurringReminderAlert queue={[{ ...mk(1), state: 'snoozed', snooze_until: '2026-12-07T20:00:00.000Z' }]} {...props} />)
    expect(screen.getByText('Pago 1')).toBeTruthy()
  })

  it('sin centro de notificaciones no se puede minimizar (no habría dónde dejarlo)', () => {
    setup({ centerAvailable: false })
    expect(screen.queryByRole('button', { name: 'Minimizar recordatorio' })).toBeNull()
  })

  it('con dos o más avisos todos arrancan compactos, cada uno con «Registrar» y «Ver opciones»', async () => {
    const user = userEvent.setup()
    const { handleRegister } = setup({ queue: [mk(1), mk(2), mk(3)] })
    // Ninguna ofrece Aplazar / Posponer hasta que se expande.
    expect(screen.queryByRole('button', { name: 'Aplazar recordatorio' })).toBeNull()
    expect(screen.getAllByRole('button', { name: 'Ver opciones del recordatorio' })).toHaveLength(3)

    // Registrar desde la fila compacta funciona igual.
    const compact = screen.getByRole('group', { name: 'Recordatorio de pago: Pago 2' })
    await user.click(within(compact).getByRole('button', { name: 'Registrar movimiento' }))
    expect(handleRegister).toHaveBeenCalledWith('r2', 't2')
  })

  it('con un solo aviso va completo; si llegan más, pasa a fila compacta', () => {
    const props = { handleRegister: vi.fn(), handleSnooze: vi.fn(), handlePostpone: vi.fn(), centerAvailable: true }
    const { rerender } = render(<RecurringReminderAlert queue={[mk(1)]} {...props} />)
    expect(screen.getByRole('button', { name: 'Aplazar recordatorio' })).toBeTruthy()
    rerender(<RecurringReminderAlert queue={[mk(1), mk(2)]} {...props} />)
    expect(screen.queryByRole('button', { name: 'Aplazar recordatorio' })).toBeNull()
  })

  it('expandir una fila compacta la pasa a completa y las demás siguen compactas', async () => {
    const user = userEvent.setup()
    setup({ queue: [mk(1), mk(2)] })
    const second = screen.getByRole('group', { name: 'Recordatorio de pago: Pago 2' })
    await user.click(within(second).getByRole('button', { name: 'Ver opciones del recordatorio' }))
    expect(within(second).getByRole('button', { name: 'Aplazar recordatorio' })).toBeTruthy()
    const first = screen.getByRole('group', { name: 'Recordatorio de pago: Pago 1' })
    expect(within(first).queryByRole('button', { name: 'Aplazar recordatorio' })).toBeNull()
    expect(screen.getAllByRole('button', { name: 'Aplazar recordatorio' })).toHaveLength(1)
    expect(within(first).getByRole('button', { name: 'Ver opciones del recordatorio' })).toBeTruthy()
  })
})
