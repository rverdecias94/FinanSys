import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest'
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

// Radix Select usa APIs del navegador que jsdom no trae.
beforeAll(() => {
  Element.prototype.hasPointerCapture ??= () => false
  Element.prototype.releasePointerCapture ??= () => {}
  Element.prototype.scrollIntoView ??= () => {}
})
afterEach(() => { vi.useRealTimers() })

const setNow = (iso) => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(iso))
}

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
    expect(within(region).getAllByRole('button', { name: 'Expandir recordatorio' })).toHaveLength(3)
    expect(screen.queryByText('Pago 4')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: /\+2 más/ }))
    expect(onOpenCenter).toHaveBeenCalledTimes(1)
  })

  it('mantiene las 3 acciones: registrar, aplazar (hora) y posponer (día)', async () => {
    setNow('2026-12-07T10:00:00')
    const user = userEvent.setup()
    const { handleRegister, handleSnooze, handlePostpone } = setup()

    await user.click(screen.getByRole('button', { name: 'Registrar movimiento' }))
    expect(handleRegister).toHaveBeenCalledWith('r1', 't1')

    await user.click(screen.getByRole('button', { name: 'Aplazar recordatorio' }))
    await user.click(screen.getByLabelText(/qué hora/i))
    await user.click(screen.getByRole('option', { name: '23' }))
    await user.click(screen.getByRole('combobox', { name: 'Hora del recordatorio: minutos' }))
    await user.click(screen.getByRole('option', { name: '30' }))
    await user.click(screen.getByRole('button', { name: 'Aplazar' }))
    expect(handleSnooze).toHaveBeenCalledTimes(1)
    expect(handleSnooze.mock.calls[0][0]).toBe('r1')
    expect(handleSnooze.mock.calls[0][1]).toBe(new Date('2026-12-07T23:30:00').toISOString())
    expect(handleSnooze.mock.calls[0][1]).toMatch(/Z$/) // instante ISO con zona, no hora ambigua

    await user.click(screen.getByRole('button', { name: 'Volver' }))
    await user.click(screen.getByRole('button', { name: 'Posponer a otro día del mes' }))
    const day = screen.getByLabelText(/qué día/i)
    const target = day.getAttribute('max')
    fireEvent.change(day, { target: { value: target } })
    await user.click(screen.getByRole('button', { name: 'Posponer' }))
    expect(handlePostpone).toHaveBeenCalledWith('r1', target)
  })

  it('«Ocultar» quita la tarjeta sin resolverla y el evento de la campana la vuelve a mostrar', async () => {
    const user = userEvent.setup()
    const { handleRegister, handleSnooze, handlePostpone } = setup()
    await user.click(screen.getByRole('button', { name: 'Ocultar recordatorio' }))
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
    await user.click(screen.getByRole('button', { name: 'Ocultar recordatorio' }))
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
    expect(screen.queryByRole('button', { name: 'Ocultar recordatorio' })).toBeNull()
  })

  it('aplazar no abre el reloj del teléfono (sus botones se cortaban en Android)', async () => {
    const { container } = setup()
    await userEvent.click(screen.getByRole('button', { name: 'Aplazar recordatorio' }))
    expect(container.querySelector('input[type="time"]')).toBeNull()
  })

  it('casi a medianoche no ofrece horas pasadas y explica que se use «Posponer»', async () => {
    setNow('2026-12-07T23:50:00')
    setup()
    await userEvent.click(screen.getByRole('button', { name: 'Aplazar recordatorio' }))
    expect(screen.getByLabelText(/qué hora/i)).toBeDisabled()
    expect(screen.getByText(/ya no quedan horas/i)).toBeTruthy()
  })

  it('con dos o más avisos todos arrancan colapsados: sin «Registrar» ni «Aplazar» hasta expandir', () => {
    setup({ queue: [mk(1), mk(2), mk(3)] })
    expect(screen.queryByRole('button', { name: /Registrar movimiento/ })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Aplazar recordatorio' })).toBeNull()
    expect(screen.getAllByRole('button', { name: 'Expandir recordatorio' })).toHaveLength(3)
  })

  it('expandir y colapsar con los botones de cada tarjeta, de forma independiente', async () => {
    const user = userEvent.setup()
    const { handleRegister } = setup({ queue: [mk(1), mk(2)] })
    const second = screen.getByRole('group', { name: 'Recordatorio de pago: Pago 2' })
    await user.click(within(second).getByRole('button', { name: 'Expandir recordatorio' }))
    expect(within(second).getByRole('button', { name: 'Registrar movimiento' })).toBeTruthy()
    expect(within(second).getByRole('button', { name: 'Aplazar recordatorio' })).toBeTruthy()
    // La otra sigue colapsada.
    const first = screen.getByRole('group', { name: 'Recordatorio de pago: Pago 1' })
    expect(within(first).queryByRole('button', { name: 'Registrar movimiento' })).toBeNull()

    await user.click(within(second).getByRole('button', { name: 'Registrar movimiento' }))
    expect(handleRegister).toHaveBeenCalledWith('r2', 't2')

    await user.click(within(second).getByRole('button', { name: 'Colapsar recordatorio' }))
    expect(within(second).queryByRole('button', { name: 'Registrar movimiento' })).toBeNull()
  })

  it('un solo aviso va expandido y se puede colapsar; si llegan más, queda colapsado', async () => {
    const user = userEvent.setup()
    const props = { handleRegister: vi.fn(), handleSnooze: vi.fn(), handlePostpone: vi.fn(), centerAvailable: true }
    const { rerender } = render(<RecurringReminderAlert queue={[mk(1)]} {...props} />)
    expect(screen.getByRole('button', { name: 'Registrar movimiento' })).toBeTruthy()
    rerender(<RecurringReminderAlert queue={[mk(1), mk(2)]} {...props} />)
    expect(screen.queryByRole('button', { name: 'Registrar movimiento' })).toBeNull()
    rerender(<RecurringReminderAlert queue={[mk(1)]} {...props} />)
    await user.click(screen.getByRole('button', { name: 'Colapsar recordatorio' }))
    expect(screen.queryByRole('button', { name: 'Registrar movimiento' })).toBeNull()
  })
})
