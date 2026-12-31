import { beforeEach, describe, expect, it, vi } from 'vitest'

const small = new Blob(['s'], { type: 'image/webp' })
const upload = vi.fn()
const remove = vi.fn()
const getPublicUrl = vi.fn()
const prepareUpload = vi.fn()

// La compresión real se prueba en utils/imageCompress.test.js (jsdom no tiene canvas).
vi.mock('@/utils/imageCompress', () => ({ prepareUpload: (...a) => prepareUpload(...a) }))

vi.mock('@/config/supabase', () => ({
  supabase: {
    storage: {
      from: () => ({
        upload,
        remove,
        getPublicUrl,
      }),
    },
  },
}))

vi.mock('@/services/notifyWrap', () => ({
  withCrud: async (_meta, fn) => fn(),
}))

vi.mock('@/services/auditLogger', () => ({
  logAction: vi.fn(),
}))

vi.mock('@/services/exchangeRates', () => ({
  getRateForDate: vi.fn(async () => null),
}))

describe('P0-001 adjuntos transaction-images', () => {
  beforeEach(() => {
    upload.mockReset()
    remove.mockReset()
    getPublicUrl.mockReset()
    getPublicUrl.mockImplementation((p) => ({ data: { publicUrl: `https://x/storage/v1/object/public/transaction-images/${p}` } }))
    prepareUpload.mockReset()
    prepareUpload.mockImplementation(async () => ({ blob: small, ext: 'webp', type: 'image/webp' }))
  })

  it('sube la versión comprimida, no el archivo original', async () => {
    upload.mockResolvedValue({ error: null })
    const { uploadAttachments } = await import('./finanzas')
    const file = new File(['img'], 'comp.png', { type: 'image/png' })
    const [url] = await uploadAttachments([file], 'biz-1')
    expect(prepareUpload).toHaveBeenCalledWith(file, 'receipt')
    const [path, body, opts] = upload.mock.calls[0]
    expect(path).toMatch(/^biz-1\/.+\.webp$/)
    expect(body).toBe(small)
    expect(opts).toMatchObject({ contentType: 'image/webp' })
    expect(url).toMatch(/\.webp$/)
  })

  it('si un archivo no es válido no sube ninguno', async () => {
    prepareUpload.mockResolvedValueOnce({ blob: small, ext: 'webp', type: 'image/webp' })
      .mockRejectedValueOnce(new Error('supera 2 MB'))
    const { uploadAttachments } = await import('./finanzas')
    await expect(uploadAttachments([new File(['a'], 'a.png'), new File(['b'], 'b.pdf')], 'biz-1')).rejects.toThrow(/2 MB/)
    expect(upload).not.toHaveBeenCalled()
  })

  it('si falla una subida a mitad, borra las ya subidas', async () => {
    upload.mockResolvedValueOnce({ error: null }).mockResolvedValueOnce({ error: new Error('red') })
    remove.mockResolvedValue({ error: null })
    const { uploadAttachments } = await import('./finanzas')
    await expect(uploadAttachments([new File(['a'], 'a.png'), new File(['b'], 'b.png')], 'biz-1')).rejects.toThrow('red')
    expect(remove).toHaveBeenCalledWith([upload.mock.calls[0][0]])
  })

  it('uploadPendingAttachments cambia las fotos por URLs antes de guardar (si no, se perdían)', async () => {
    upload.mockResolvedValue({ error: null })
    const { uploadPendingAttachments } = await import('./finanzas')
    const { serializeTransactionPayload } = await import('@/offline/serializeMutation')
    const ready = await uploadPendingAttachments(
      { amount: 5, attachments: ['https://x/vieja.jpg', new File(['a'], 'a.png', { type: 'image/png' })] }, 'biz-1')
    expect(serializeTransactionPayload(ready).attachments).toEqual(['https://x/vieja.jpg', expect.stringMatching(/\.webp$/)])
  })

  it('uploadAttachments exige carpeta businessId', async () => {
    const { uploadAttachments } = await import('./finanzas')
    await expect(uploadAttachments([new File(['x'], 'a.png')], null)).rejects.toThrow(/businessId/)
  })

  it('uploadAttachments usa prefijo {businessId}/', async () => {
    upload.mockResolvedValue({ error: null })
    getPublicUrl.mockReturnValue({
      data: { publicUrl: 'https://example.test/storage/v1/object/public/transaction-images/biz-1/f.png' },
    })
    const { uploadAttachments } = await import('./finanzas')
    const file = new File(['img'], 'comp.png', { type: 'image/png' })
    await uploadAttachments([file], 'biz-1')
    expect(upload).toHaveBeenCalledTimes(1)
    const [path] = upload.mock.calls[0]
    expect(path.startsWith('biz-1/')).toBe(true)
  })

  it('deleteAttachments no intenta borrar rutas fuera del negocio', async () => {
    remove.mockResolvedValue({ error: null })
    const { deleteAttachments } = await import('./finanzas')
    await deleteAttachments(
      [
        'https://x/storage/v1/object/public/transaction-images/biz-A/a.png',
        'https://x/storage/v1/object/public/transaction-images/biz-B/b.png',
      ],
      'biz-A'
    )
    expect(remove).toHaveBeenCalledWith(['biz-A/a.png'])
  })
})
