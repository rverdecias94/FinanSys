import { beforeEach, describe, expect, it, vi } from 'vitest'

const small = new Blob(['s'], { type: 'image/webp' })
const upload = vi.fn()
const remove = vi.fn()
const update = vi.fn()

vi.mock('@/utils/imageCompress', () => ({
  prepareUpload: vi.fn(async (_file, preset) => (preset === 'logo'
    ? { blob: small, ext: 'png', type: 'image/png' }
    : { blob: small, ext: 'webp', type: 'image/webp' })),
}))
vi.mock('@/services/auditLogger', () => ({ logAction: vi.fn() }))
vi.mock('@/config/supabase', () => ({
  supabase: {
    storage: {
      from: () => ({ upload, remove, getPublicUrl: (p) => ({ data: { publicUrl: `https://x/${p}` } }) }),
    },
    from: () => ({ update: (v) => { update(v); return { eq: async () => ({ error: null }) } } }),
  },
}))

const photo = new File(['grande'], 'Foto.JPG', { type: 'image/jpeg' })

describe('imágenes de tienda y logo', () => {
  beforeEach(() => {
    upload.mockReset().mockResolvedValue({ error: null })
    remove.mockReset().mockResolvedValue({ error: null })
    update.mockReset()
  })

  it('la foto de producto se sube comprimida y borra la versión anterior de otro formato', async () => {
    const { uploadProductImage } = await import('./store')
    const url = await uploadProductImage({ businessId: 'biz', productId: 7, file: photo })
    expect(upload).toHaveBeenCalledWith('biz/7.webp', small, expect.objectContaining({ contentType: 'image/webp', upsert: true }))
    expect(url).toMatch(/^https:\/\/x\/biz\/7\.webp\?t=/)
    expect(remove).toHaveBeenCalledWith(['biz/7.jpg', 'biz/7.jpeg', 'biz/7.png'])
  })

  it('si no se pudo borrar la versión anterior, la foto nueva queda igual', async () => {
    remove.mockRejectedValue(new Error('red'))
    const { uploadProductImage } = await import('./store')
    await expect(uploadProductImage({ businessId: 'biz', productId: 7, file: photo })).resolves.toMatch(/webp/)
  })

  it('el banner se sube comprimido', async () => {
    const { uploadStoreBanner } = await import('./store')
    await uploadStoreBanner({ businessId: 'biz', file: photo })
    expect(upload).toHaveBeenCalledWith('biz/banner.webp', small, expect.objectContaining({ contentType: 'image/webp' }))
    expect(update).toHaveBeenCalledWith({ store_banner_url: expect.stringContaining('banner.webp') })
  })

  it('el logo se sube comprimido en PNG', async () => {
    const { uploadCompanyLogo } = await import('./businessSettings')
    await uploadCompanyLogo('u1', 'u1', new File(['x'], 'l.png', { type: 'image/png' }))
    expect(upload).toHaveBeenCalledWith('u1/logo.png', small, expect.objectContaining({ contentType: 'image/png' }))
  })
})
