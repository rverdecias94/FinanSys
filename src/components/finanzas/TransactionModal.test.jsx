import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { TransactionModal } from './TransactionModal'
import { notify } from '@/services/notifications'

// La compresión real necesita canvas/createImageBitmap (no hay en jsdom): se simula la
// preparación al elegir. Una foto llamada «enorme*» no cabe ni comprimida.
vi.mock('@/utils/imageCompress', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    prepareFileOnPick: vi.fn(async (file) => {
      if (file.name.startsWith('enorme')) throw new Error('La imagen sigue siendo demasiado grande. Prueba con otra captura.')
      return new File([new Uint8Array(180 * 1024)], file.name.replace(/\.[^.]+$/, '.webp'), { type: 'image/webp' })
    }),
  }
})

// Cobertura de P1.1 (cableado de la prop `currencies`) y P1.2 (modo solo-lectura).
// El modal es autocontenido (recibe todo por props, usa react-hook-form interno),
// así que se renderiza sin providers. El cleanup global vive en setupTests.js.

const baseProps = {
  open: true,
  onOpenChange: () => {},
  onSubmit: vi.fn(),
  accounts: [],
}

describe('TransactionModal — solo lectura (P1.2)', () => {
  it('en readonly muestra "Ver Movimiento", solo el botón Cerrar y los campos deshabilitados', () => {
    render(
      <TransactionModal
        {...baseProps}
        currencies={[{ code: 'USD', is_default: true }]}
        readonly
      />
    )

    expect(screen.getByText('Ver Movimiento')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Cerrar' }).some((b) => b.textContent.trim() === 'Cerrar')).toBe(true)
    // No debe existir vía para guardar/editar desde "Ver".
    expect(screen.queryByRole('button', { name: 'Revisar Datos' })).not.toBeInTheDocument()
    // El <fieldset disabled> deshabilita los controles (toBeDisabled mira el fieldset ancestro).
    expect(screen.getByPlaceholderText('0.00')).toBeDisabled()
  })

  it('en modo editable muestra "Revisar Datos" y los campos habilitados', () => {
    render(
      <TransactionModal
        {...baseProps}
        currencies={[{ code: 'USD', is_default: true }]}
      />
    )

    expect(screen.getByRole('button', { name: 'Revisar Datos' })).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Cerrar' }).some((b) => b.textContent.trim() === 'Cerrar')).toBe(false)
    expect(screen.getByPlaceholderText('0.00')).toBeEnabled()
  })
})

describe('TransactionModal — moneda (P1.1)', () => {
  it('usa la moneda por defecto del negocio (no el USD fijo) cuando se pasa `currencies`', () => {
    render(
      <TransactionModal
        {...baseProps}
        currencies={[{ code: 'EUR', is_default: true }, { code: 'USD' }]}
      />
    )

    // El "Total Estimado" refleja la moneda activa = EUR, demostrando que la prop
    // `currencies` gobierna el valor por defecto (antes caía a USD por el bug de prop).
    expect(screen.getByText(/0\.00\s+EUR/)).toBeInTheDocument()
  })
})

describe('TransactionModal — período cerrado', () => {
  it('conserva el día de calendario al abrir fecha date-only en solo lectura', () => {
    render(
      <TransactionModal
        {...baseProps}
        currencies={[{ code: 'USD', is_default: true }]}
        readonly
        transaction={{
          id: 43,
          type: 'expense',
          date: '2026-12-02',
          amount: 10,
          currency: 'USD',
          category: 'Servicios',
          description: 'Gasto con fecha date-only',
        }}
      />
    )

    expect(screen.getByText('2 de diciembre de 2026')).toBeInTheDocument()
  })

  it('abre en solo lectura un movimiento dentro del cierre (sin Revisar Datos)', () => {
    render(
      <TransactionModal
        {...baseProps}
        currencies={[{ code: 'USD', is_default: true }]}
        closedThrough="2026-10-31"
        transaction={{
          id: 42,
          type: 'expense',
          date: '2026-10-30',
          amount: 10,
          currency: 'USD',
          category: 'Servicios',
          description: 'Gasto cerrado',
        }}
      />
    )

    expect(screen.getByText('Ver Movimiento')).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent(/Período cerrado hasta 31\/10\/2026/)
    expect(screen.queryByRole('button', { name: 'Revisar Datos' })).not.toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Cerrar' }).some((b) => b.textContent.trim() === 'Cerrar')).toBe(true)
  })

  it('bloquea guardar si la fecha por defecto cae en el cierre (alta)', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 9, 15)) // 15/10/2026 dentro del cierre
    try {
      render(
        <TransactionModal
          {...baseProps}
          currencies={[{ code: 'USD', is_default: true }]}
          closedThrough="2026-10-31"
        />
      )
      expect(screen.getByRole('status')).toHaveTextContent(/Elige una fecha posterior/)
      expect(screen.getByRole('button', { name: 'Revisar Datos' })).toBeDisabled()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('TransactionModal — modo simple + «Más opciones»', () => {
  const currencies = [{ code: 'USD', is_default: true }]

  it('en un alta muestra solo lo esencial y muestra Estado y oculta método de pago, contacto, notas y adjuntos', () => {
    render(<TransactionModal {...baseProps} currencies={currencies} contacts={[{ id: 1, name: 'Ana' }]} />)

    expect(screen.getByText('Monto')).toBeInTheDocument()
    expect(screen.getByText('Categoría')).toBeInTheDocument()
    expect(screen.getByText('Descripción')).toBeInTheDocument()
    expect(screen.queryByText('Método de Pago')).not.toBeInTheDocument()
    expect(screen.queryByText('Contacto (opcional)')).not.toBeInTheDocument()
    expect(screen.getByText('Estado')).toBeInTheDocument()
    expect(screen.queryByText('Notas Adicionales')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Más opciones/ })).toHaveAttribute('aria-expanded', 'false')
  })

  it('«Más opciones» despliega y recoge el resto de campos', () => {
    render(<TransactionModal {...baseProps} currencies={currencies} />)

    fireEvent.click(screen.getByRole('button', { name: /Más opciones/ }))
    expect(screen.getByText('Método de Pago')).toBeInTheDocument()
    expect(screen.getByText('Contacto (opcional)')).toBeInTheDocument()
    expect(screen.getByText('Estado')).toBeInTheDocument()
    expect(screen.getByText('Notas Adicionales')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Menos opciones/ }))
    expect(screen.queryByText('Método de Pago')).not.toBeInTheDocument()
  })

  it('al editar muestra todos los campos (nada oculto) y sin botón de plegar', () => {
    render(
      <TransactionModal
        {...baseProps}
        currencies={currencies}
        transaction={{
          id: 7, type: 'expense', date: '2026-12-02', amount: 10, currency: 'USD',
          category: 'Servicios', description: 'Luz', status: 'paid',
        }}
      />
    )
    expect(screen.getByText('Método de Pago')).toBeInTheDocument()
    expect(screen.getByText('Estado')).toBeInTheDocument()
  })

  it('con impuesto por defecto abre «Más opciones» para que no quede un cálculo oculto', () => {
    render(
      <TransactionModal
        {...baseProps}
        currencies={currencies}
        taxSettings={{ taxLabel: 'IVA', defaultTaxRate: 16 }}
      />
    )
    expect(screen.getByText('Tasa %')).toBeInTheDocument()
  })

  it('en solo lectura muestra todo sin botón «Más opciones»', () => {
    render(<TransactionModal {...baseProps} currencies={currencies} readonly />)
    expect(screen.queryByRole('button', { name: /Más opciones/ })).not.toBeInTheDocument()
    expect(screen.getByText('Método de Pago')).toBeInTheDocument()
  })
})

describe('TransactionModal — campos obligatorios por caso', () => {
  const currencies = [{ code: 'USD', is_default: true }]
  const pendingTx = {
    id: 9, type: 'expense', date: '2026-12-02', amount: 10, currency: 'USD',
    category: 'Servicios', description: 'Luz', status: 'pending', due_date: null, contact_id: null,
  }

  it('por cobrar o por pagar: contacto y vencimiento son obligatorios y visibles', () => {
    render(<TransactionModal {...baseProps} currencies={currencies} transaction={pendingTx} contacts={[{ id: 1, name: 'Ana' }]} />)
    expect(screen.queryByText('Contacto (opcional)')).not.toBeInTheDocument()
    expect(screen.getByText(/^Contacto/)).toBeInTheDocument()
    expect(screen.getByText(/Fecha de vencimiento/)).toBeInTheDocument()
  })

  it('no deja revisar un movimiento por pagar sin contacto ni vencimiento', async () => {
    const onSubmit = vi.fn()
    render(<TransactionModal {...baseProps} onSubmit={onSubmit} currencies={currencies} transaction={pendingTx} contacts={[{ id: 1, name: 'Ana' }]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Revisar Datos' }))
    await waitFor(() => expect(screen.getByText('Indica a quién le debes')).toBeInTheDocument())
    expect(screen.getByText('Indica la fecha de vencimiento')).toBeInTheDocument()
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('un movimiento pagado no exige contacto ni vencimiento', () => {
    render(<TransactionModal {...baseProps} currencies={currencies} transaction={{ ...pendingTx, status: 'paid' }} />)
    expect(screen.getByText('Contacto (opcional)')).toBeInTheDocument()
  })
})

describe('TransactionModal — sección (F4)', () => {
  it('sin secciones no muestra el campo (negocios simples no ven nada nuevo)', () => {
    render(<TransactionModal {...baseProps} currencies={[{ code: 'USD', is_default: true }]} />)
    expect(screen.queryByText('Sección')).not.toBeInTheDocument()
  })

  it('con secciones muestra el selector opcional', () => {
    render(
      <TransactionModal
        {...baseProps}
        currencies={[{ code: 'USD', is_default: true }]}
        sections={[{ key: 'cafeteria', name: 'Cafetería' }]}
      />
    )
    expect(screen.getByText('Sección')).toBeInTheDocument()
    expect(screen.getByText('Solo para tus reportes: no cambia saldos ni cajas.')).toBeInTheDocument()
  })
})

describe('TransactionModal — adjuntos', () => {
  it('comprime la foto al elegirla, muestra el peso final y rechaza al momento lo que pasa de 2 MB', async () => {
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:x' }))
    const errorSpy = vi.spyOn(notify, 'error').mockImplementation(() => {})
    render(<TransactionModal {...baseProps} currencies={[{ code: 'USD', is_default: true }]} />)
    fireEvent.click(screen.getByRole('button', { name: /Más opciones/ }))
    const big = (name, type, mb = 3) => new File([new Uint8Array(mb * 1024 * 1024)], name, { type })
    fireEvent.change(document.querySelector('input[type="file"]'), {
      target: {
        files: [
          big('foto.jpg', 'image/jpeg', 12),
          big('factura.pdf', 'application/pdf'),
          big('enorme.jpg', 'image/jpeg', 12),
        ],
      },
    })
    // El PDF de 3 MB se rechaza en el acto, sin esperar a guardar.
    expect(errorSpy).toHaveBeenCalledWith(expect.stringMatching(/factura\.pdf.*2 MB/))
    await waitFor(() => expect(screen.getAllByAltText('Vista previa del comprobante')).toHaveLength(1))
    expect(screen.getByText('12,0 MB → 180 KB')).toBeInTheDocument()
    await waitFor(() => expect(errorSpy).toHaveBeenCalledWith(expect.stringMatching(/«enorme\.jpg»: .*demasiado grande/)))
    expect(screen.queryByText(/Preparando/)).not.toBeInTheDocument()
    errorSpy.mockRestore()
    vi.unstubAllGlobals()
  })
})
