import { describe, it, expect, vi, afterEach } from 'vitest'
import { fitWithin, extensionForMime, compressImage, prepareUpload, uploadProblem, prepareFileOnPick, formatFileSize, MAX_UPLOAD_BYTES } from './imageCompress'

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

const MB = 1024 * 1024
const fileOf = (bytes, name, type) => new File([new Uint8Array(bytes)], name, { type })

/** Navegador simulado: foto de `width`×`height` cuyo resultado pesa `outBytes(type, q)`. */
function stubBrowser({ width, height, outBytes }) {
  vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ width, height, close: vi.fn() }))
  const ctx = { fillRect: vi.fn(), drawImage: vi.fn() }
  vi.spyOn(document, 'createElement').mockReturnValue({
    getContext: () => ctx,
    toBlob: (cb, type, q) => cb(new Blob([new Uint8Array(outBytes(type, q))], { type })),
  })
  return ctx
}

describe('prepareUpload (todas las subidas)', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

  it('una foto de móvil de 4 MB no se rechaza: se comprime', async () => {
    stubBrowser({ width: 4000, height: 3000, outBytes: () => 90_000 })
    const out = await prepareUpload(fileOf(4 * MB, 'foto.jpg', 'image/jpeg'), 'product')
    expect(out).toMatchObject({ ext: 'webp', type: 'image/webp', width: 1000, height: 750 })
    expect(out.blob.size).toBe(90_000)
  })

  it('nunca devuelve más de 2 MB: baja la calidad y, si no alcanza, avisa', async () => {
    stubBrowser({ width: 4000, height: 3000, outBytes: (_t, q) => (q > 0.45 ? 3 * MB : MB) })
    expect((await prepareUpload(fileOf(4 * MB, 'a.jpg', 'image/jpeg'), 'receipt')).blob.size).toBeLessThanOrEqual(MAX_UPLOAD_BYTES)
    vi.restoreAllMocks()
    stubBrowser({ width: 4000, height: 3000, outBytes: () => 3 * MB })
    await expect(prepareUpload(fileOf(4 * MB, 'a.jpg', 'image/jpeg'), 'receipt')).rejects.toThrow(/demasiado grande/)
  })

  it('si la imagen original ya pesa menos que la comprimida, sube la original', async () => {
    stubBrowser({ width: 400, height: 300, outBytes: () => 9_000 })
    const file = fileOf(5_000, 'mini.jpg', 'image/jpeg')
    const out = await prepareUpload(file, 'product')
    expect(out.blob).toBe(file)
    expect(out).toMatchObject({ ext: 'jpg', type: 'image/jpeg' })
  })

  it('el logo sigue en PNG y conserva la transparencia', async () => {
    const ctx = stubBrowser({ width: 2000, height: 1000, outBytes: () => 50_000 })
    const out = await prepareUpload(fileOf(MB, 'logo.png', 'image/png'), 'logo')
    expect(out).toMatchObject({ ext: 'png', type: 'image/png', width: 512 })
    expect(ctx.fillRect).not.toHaveBeenCalled()
  })

  it('PDF y SVG viajan tal cual hasta 2 MB', async () => {
    const pdf = fileOf(MB, 'factura.pdf', 'application/pdf')
    expect(await prepareUpload(pdf, 'receipt')).toMatchObject({ blob: pdf, ext: 'pdf', type: 'application/pdf' })
    const svg = fileOf(500, 'logo.svg', 'image/svg+xml')
    expect(await prepareUpload(svg, 'logo')).toMatchObject({ blob: svg, ext: 'svg' })
    await expect(prepareUpload(fileOf(2 * MB + 1, 'x.pdf', 'application/pdf'), 'receipt')).rejects.toThrow(/2 MB/)
  })

  it('uploadProblem avisa al elegir el archivo', () => {
    expect(uploadProblem(fileOf(4 * MB, 'a.jpg', 'image/jpeg'), 'receipt')).toBeNull()
    expect(uploadProblem(fileOf(3 * MB, 'a.pdf', 'application/pdf'), 'receipt')).toMatch(/2 MB/)
    expect(uploadProblem(fileOf(10, 'a.pdf', 'application/pdf'), 'product')).toMatch(/Formato no permitido/)
    expect(uploadProblem(fileOf(10, 'a.jpg', 'image/jpeg'), 'logo')).toMatch(/Formato no permitido/)
  })
})

describe('prepareFileOnPick (al elegir el archivo)', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

  it('devuelve la foto ya comprimida y no la recomprime al subir', async () => {
    stubBrowser({ width: 4000, height: 3000, outBytes: () => 90_000 })
    const ready = await prepareFileOnPick(fileOf(12 * MB, 'IMG_001.jpg', 'image/jpeg'), 'receipt')
    expect(ready).toBeInstanceOf(File)
    expect(ready).toMatchObject({ name: 'IMG_001.webp', type: 'image/webp', size: 90_000 })
    const bitmaps = globalThis.createImageBitmap.mock.calls.length
    const out = await prepareUpload(ready, 'receipt')
    expect(out).toMatchObject({ blob: ready, ext: 'webp', type: 'image/webp' })
    expect(globalThis.createImageBitmap.mock.calls.length).toBe(bitmaps)
  })

  it('avisa en el momento si ni comprimida baja de 2 MB', async () => {
    stubBrowser({ width: 4000, height: 3000, outBytes: () => 3 * MB })
    await expect(prepareFileOnPick(fileOf(12 * MB, 'a.jpg', 'image/jpeg'), 'receipt')).rejects.toThrow(/demasiado grande/)
  })

  it('PDF: pasa tal cual si cabe y se rechaza si pasa de 2 MB', async () => {
    const pdf = fileOf(MB, 'factura.pdf', 'application/pdf')
    expect(await prepareFileOnPick(pdf, 'receipt')).toBe(pdf)
    expect(await prepareUpload(pdf, 'receipt')).toMatchObject({ blob: pdf, ext: 'pdf' })
    await expect(prepareFileOnPick(fileOf(3 * MB, 'b.pdf', 'application/pdf'), 'receipt')).rejects.toThrow(/2 MB/)
  })

  it('formatFileSize en español', () => {
    expect(formatFileSize(180 * 1024)).toBe('180 KB')
    expect(formatFileSize(12 * MB)).toBe('12,0 MB')
    expect(formatFileSize(10)).toBe('1 KB')
  })
})
