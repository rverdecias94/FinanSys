import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import PosOfflineBanner from './PosOfflineBanner'

describe('PosOfflineBanner', () => {
  it('en línea y sin cola no pinta nada', () => {
    const { container } = render(<PosOfflineBanner online queued={0} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('sin conexión avisa que se puede cobrar y que el stock no se valida', () => {
    render(<PosOfflineBanner online={false} queued={0} />)
    expect(screen.getByRole('status')).toHaveTextContent(/Sin conexión/)
    expect(screen.getByRole('status')).toHaveTextContent(/no se valida hasta entonces/)
  })

  it('cuenta las ventas pendientes (singular/plural) y dice si sincroniza ahora', () => {
    const { rerender } = render(<PosOfflineBanner online={false} queued={1} />)
    expect(screen.getByRole('status')).toHaveTextContent('1 venta pendiente de sincronizar')
    expect(screen.getByRole('status')).toHaveTextContent('Se subirán al volver la conexión')
    rerender(<PosOfflineBanner online queued={3} />)
    expect(screen.getByRole('status')).toHaveTextContent('3 ventas pendientes de sincronizar')
    expect(screen.getByRole('status')).toHaveTextContent('Sincronizando…')
  })
})
