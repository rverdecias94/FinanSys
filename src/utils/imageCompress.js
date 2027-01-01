// Compresión de imágenes en el navegador para TODAS las subidas (ver `prepareUpload`).
// Una foto de móvil pesa 3–8 MB: se reduce por el lado largo y se pasa a WebP/JPEG ~0.6
// (normalmente ~100 KB), respetando la orientación EXIF (createImageBitmap + imageOrientation).
// 1280 px a 0.6 mantiene legible la letra pequeña de una factura A4 fotografiada entera.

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
export async function compressImage(file, { maxSide = PROOF_MAX_SIDE, quality = 0.6, maxBytes = PROOF_MAX_BYTES, png = false } = {}) {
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
    ctx.imageSmoothingQuality = 'high' // al reducir mucho, la letra pequeña sigue nítida
    if (!png) {
      ctx.fillStyle = '#ffffff' // PNG con transparencia → fondo blanco al pasar a JPEG
      ctx.fillRect(0, 0, width, height)
    }
    ctx.drawImage(bitmap, 0, 0, width, height)

    // WebP primero; Safari antiguo devuelve PNG → se cae a JPEG.
    let q = quality
    let blob = await canvasToBlob(canvas, png ? 'image/png' : 'image/webp', q)
    if (!png && blob?.type !== 'image/webp') blob = await canvasToBlob(canvas, 'image/jpeg', q)

    // Si aún pesa de más, baja calidad en pasos.
    while (!png && blob && blob.size > maxBytes && q > 0.4) {
      q -= 0.1
      blob = await canvasToBlob(canvas, blob.type, q)
    }
    if (!blob) throw new Error('No se pudo procesar la imagen')

    // Una imagen que ya era pequeña puede pesar MÁS al recomprimirla: se queda la original.
    const reusable = png ? ['image/png'] : ['image/jpeg', 'image/png', 'image/webp']
    if (width === bitmap.width && height === bitmap.height && file.size <= blob.size && reusable.includes(file.type)) {
      blob = file
    }
    if (blob.size > maxBytes) throw new Error('La imagen sigue siendo demasiado grande. Prueba con otra captura.')

    return { blob, width, height, type: blob.type, ext: extensionForMime(blob.type) }
  } finally {
    bitmap.close?.()
  }
}

/** Tope de cualquier archivo que se sube (= límite de los buckets en Supabase Storage). */
export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024

// `raw`: tipos que no se pueden recomprimir en el navegador y viajan tal cual (con el tope).
const UPLOAD_PRESETS = {
  receipt: { maxSide: PROOF_MAX_SIDE, quality: 0.6, images: /^image\/(?!svg)/, raw: { 'application/pdf': 'pdf' }, formats: 'una foto o un PDF' },
  product: { maxSide: 1000, quality: 0.7, images: /^image\/(jpeg|png|webp)$/, raw: {}, formats: 'una foto JPG, PNG o WebP' },
  banner: { maxSide: 1600, quality: 0.7, images: /^image\/(jpeg|png|webp)$/, raw: {}, formats: 'una foto JPG, PNG o WebP' },
  logo: { maxSide: 512, png: true, images: /^image\/png$/, raw: { 'image/svg+xml': 'svg' }, formats: 'PNG o SVG' },
}

/**
 * Motivo (en español) por el que un archivo no se puede subir, o `null` si es válido.
 * El peso solo se mira en lo que NO se comprime: una foto de 5 MB del móvil es válida,
 * porque lo que se sube es su versión reducida.
 */
export function uploadProblem(file, presetName) {
  const preset = UPLOAD_PRESETS[presetName]
  const type = String(file?.type || '')
  if (preset.images.test(type)) return null
  if (!preset.raw[type]) return `Formato no permitido. Usa ${preset.formats}.`
  if (file.size > MAX_UPLOAD_BYTES) return `«${file.name}» supera el máximo de 2 MB. Reduce su tamaño e inténtalo de nuevo.`
  return null
}

// Archivos ya comprimidos y validados al elegirlos: `prepareUpload` no los vuelve a tocar.
const PREPARED = new WeakSet()

/**
 * Deja un archivo listo para subir: imágenes comprimidas, PDF/SVG tal cual, nunca más de 2 MB.
 * Toda subida nueva a Storage debe pasar por aquí. Devuelve `{ blob, type, ext }`.
 */
export async function prepareUpload(file, presetName) {
  const { maxSide, quality, png, raw } = UPLOAD_PRESETS[presetName]
  // Ya preparado al elegirlo (`prepareFileOnPick`): se sube tal cual, sin recomprimir.
  if (PREPARED.has(file)) {
    return { blob: file, type: file.type, ext: raw[file.type] || extensionForMime(file.type) }
  }
  const problem = uploadProblem(file, presetName)
  if (problem) throw new Error(problem)
  if (raw[file.type]) return { blob: file, type: file.type, ext: raw[file.type] }
  return compressImage(file, { maxSide, quality, png, maxBytes: MAX_UPLOAD_BYTES })
}

/**
 * Prepara un archivo EN EL MOMENTO de elegirlo (no al guardar): comprueba el formato,
 * comprime la foto y confirma que lo que se subirá no pasa de 2 MB. Devuelve un `File`
 * listo para subir, o lanza Error con el motivo en español para avisarlo al instante.
 */
export async function prepareFileOnPick(file, presetName) {
  const { blob, type, ext } = await prepareUpload(file, presetName)
  if (blob.size > MAX_UPLOAD_BYTES) {
    throw new Error(`«${file.name}» supera el máximo de 2 MB. Reduce su tamaño e inténtalo de nuevo.`)
  }
  if (blob === file) {
    PREPARED.add(file)
    return file
  }
  const base = String(file.name || 'foto').replace(/\.[^.]+$/, '') || 'foto'
  const ready = new File([blob], `${base}.${ext}`, { type, lastModified: Date.now() })
  PREPARED.add(ready)
  return ready
}

/** Peso legible en español: «180 KB», «1,4 MB». */
export function formatFileSize(bytes) {
  const n = Number(bytes) || 0
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`
  return `${(n / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`
}
