import { describe, it, expect, vi } from 'vitest'
import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import ProofCapture from './ProofCapture'

vi.mock('@/utils/imageCompress', () => ({
  compressImage: vi.fn(async (file) => {
    if (file.type === 'application/pdf') throw new Error('El archivo no es una imagen')
    return { blob: new Blob(['x'], { type: 'image/webp' }), ext: 'webp', type: 'image/webp' }
  }),
}))

describe('ProofCapture', () => {
  it('abre la cámara trasera y entrega el comprobante comprimido', async () => {
    globalThis.URL.createObjectURL = vi.fn(() => 'blob:preview')
    globalThis.URL.revokeObjectURL = vi.fn()
    const onChange = vi.fn()
    render(<ProofCapture onChange={onChange} />)
    const input = screen.getByTestId('proof-input')
    expect(input).toHaveAttribute('capture', 'environment')
    fireEvent.change(input, { target: { files: [new File(['x'], 'a.jpg', { type: 'image/jpeg' })] } })
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ ext: 'webp' })))
    expect(screen.getByText('Comprobante listo')).toBeInTheDocument()

    fireEvent.click(screen.getByLabelText('Quitar foto'))
    expect(onChange).toHaveBeenLastCalledWith(null)
  })

  it('muestra el error si el archivo no es imagen', async () => {
    const onChange = vi.fn()
    render(<ProofCapture onChange={onChange} />)
    fireEvent.change(screen.getByTestId('proof-input'), {
      target: { files: [new File(['x'], 'a.pdf', { type: 'application/pdf' })] },
    })
    expect(await screen.findByRole('alert')).toHaveTextContent('no es una imagen')
    expect(onChange).toHaveBeenCalledWith(null)
  })
})
