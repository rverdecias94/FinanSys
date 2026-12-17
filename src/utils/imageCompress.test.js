import { describe, it, expect, vi, afterEach } from 'vitest'
import { fitWithin, extensionForMime, compressImage } from './imageCompress'

describe('fitWithin', () => {
  it('reduce el lado largo conservando proporción', () => {
    expect(fitWithin(4000, 3000, 1280)).toEqual({ width: 1280, height: 960 })
    expect(fitWithin(3000, 4000, 1280)).toEqual({ width: 960, height: 1280 })
  })
  it('no agranda imágenes pequeñas', () => {
    expect(fitWithin(800, 600, 1280)).toEqual({ width: 800, height: 600 })
  })
  it('dimensiones inválidas → 0', () => {
    expect(fitWithin(0, 10)).toEqual({ width: 0, height: 0 })
  })
})

describe('extensionForMime', () => {
  it('mapea a las extensiones que acepta el bucket', () => {
    expect(extensionForMime('image/webp')).toBe('webp')
    expect(extensionForMime('image/png')).toBe('png')
    expect(extensionForMime('image/jpeg')).toBe('jpg')
  })
})

describe('compressImage', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('rechaza archivos que no son imagen', async () => {
    await expect(compressImage(new File(['x'], 'a.pdf', { type: 'application/pdf' }))).rejects.toThrow(/no es una imagen/)
  })

  it('reduce y devuelve blob + extensión', async () => {
    const close = vi.fn()
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ width: 4000, height: 3000, close }))
    const ctx = { fillRect: vi.fn(), drawImage: vi.fn(), fillStyle: '' }
    const canvas = {
      width: 0, height: 0,
      getContext: () => ctx,
      toBlob: (cb, type) => cb(new Blob(['x'.repeat(1000)], { type })),
    }
    vi.spyOn(document, 'createElement').mockReturnValue(canvas)

    const out = await compressImage(new File(['x'], 'foto.jpg', { type: 'image/jpeg' }))
    expect(out.width).toBe(1280)
    expect(out.height).toBe(960)
    expect(out.ext).toBe('webp')
    expect(close).toHaveBeenCalled()
    document.createElement.mockRestore()
  })

  it('imagen ilegible → mensaje claro', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn().mockRejectedValue(new Error('bad')))
    await expect(compressImage(new File(['x'], 'a.jpg', { type: 'image/jpeg' }))).rejects.toThrow(/No se pudo leer/)
  })
})
