// Compresión de imágenes en el navegador (comprobantes de pago tomados con la cámara).
// Una foto de móvil pesa 3–8 MB: se reduce a ≤1280 px por el lado largo y WebP/JPEG ~0.75
// (normalmente <300 KB), respetando la orientación EXIF (createImageBitmap + imageOrientation).

export const PROOF_MAX_SIDE = 1280
export const PROOF_MAX_BYTES = 1024 * 1024 // = límite del bucket `payment-proofs`
export const PROOF_ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']

/** Tamaño destino conservando la proporción; nunca agranda. */
export function fitWithin(width, height, maxSide = PROOF_MAX_SIDE) {
  if (!(width > 0) || !(height > 0)) return { width: 0, height: 0 }
  const longest = Math.max(width, height)
  if (longest <= maxSide) return { width: Math.round(width), height: Math.round(height) }
  const scale = maxSide / longest
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

/** Extensión permitida por la política del bucket según el MIME resultante. */
export function extensionForMime(mime) {
  if (mime === 'image/webp') return 'webp'
  if (mime === 'image/png') return 'png'
  return 'jpg'
}

function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), type, quality))
}

/**
 * Comprime una imagen. Devuelve `{ blob, width, height, type, ext }`.
 * Lanza Error con mensaje en español si no es imagen o no se puede leer.
 */
export async function compressImage(file, { maxSide = PROOF_MAX_SIDE, quality = 0.75, maxBytes = PROOF_MAX_BYTES } = {}) {
  if (!file || !String(file.type || '').startsWith('image/')) {
    throw new Error('El archivo no es una imagen')
  }

  let bitmap
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  } catch {
    throw new Error('No se pudo leer la imagen. Prueba con otra foto.')
  }

  try {
    const { width, height } = fitWithin(bitmap.width, bitmap.height, maxSide)
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#ffffff' // PNG con transparencia → fondo blanco al pasar a JPEG
    ctx.fillRect(0, 0, width, height)
    ctx.drawImage(bitmap, 0, 0, width, height)

    // WebP primero; Safari antiguo devuelve PNG → se cae a JPEG.
    let q = quality
    let blob = await canvasToBlob(canvas, 'image/webp', q)
    if (!blob || blob.type !== 'image/webp') blob = await canvasToBlob(canvas, 'image/jpeg', q)

    // Si aún pesa de más, baja calidad en pasos.
    while (blob && blob.size > maxBytes && q > 0.4) {
      q -= 0.1
      blob = await canvasToBlob(canvas, blob.type, q)
    }
    if (!blob) throw new Error('No se pudo procesar la imagen')
    if (blob.size > maxBytes) throw new Error('La imagen sigue siendo demasiado grande. Prueba con otra captura.')

    return { blob, width, height, type: blob.type, ext: extensionForMime(blob.type) }
  } finally {
    bitmap.close?.()
  }
}
