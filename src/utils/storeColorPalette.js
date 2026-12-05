/**
 * Genera una paleta triádica completa para la tienda pública
 * a partir del color primario elegido por el dueño.
 *
 * Esquema: 3 colores equidistantes en la rueda de color (120° cada uno)
 *  A — Primary (H):       barra top, ticker, hero, botones principales
 *  B — Highlight (H+120): precios, badge de poco stock
 *  C — Third (H+240):     íconos de confianza, zonas de envío, mapa
 *
 * Derivados neutros del hue primario (bg, surface, border, muted, ink):
 * conservan el "toque" del color de la tienda, muy desaturados.
 */

function hexToHsl(hex) {
  const r = parseInt(hex.slice(1, 3), 16) / 255
  const g = parseInt(hex.slice(3, 5), 16) / 255
  const b = parseInt(hex.slice(5, 7), 16) / 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  let h = 0
  let s = 0
  const l = (max + min) / 2

  if (max !== min) {
    const d = max - min
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
    switch (max) {
      case r: h = ((g - b) / d + (g < b ? 6 : 0)) / 6; break
      case g: h = ((b - r) / d + 2) / 6; break
      case b: h = ((r - g) / d + 4) / 6; break
    }
  }

  return { h: Math.round(h * 360), s: Math.round(s * 100), l: Math.round(l * 100) }
}

function hslToHex(h, s, l) {
  const sN = s / 100
  const lN = l / 100
  const a = sN * Math.min(lN, 1 - lN)
  const f = (n) => {
    const k = (n + h / 30) % 12
    const color = lN - a * Math.max(Math.min(k - 3, 9 - k, 1), -1)
    return Math.round(255 * color).toString(16).padStart(2, '0')
  }
  return `#${f(0)}${f(8)}${f(4)}`
}

// Texto legible (oscuro o blanco) según la luminosidad del fondo.
function contrastText(l) {
  return l > 58 ? '#1a1a1a' : '#ffffff'
}

// Ajusta la luminosidad del color triádico para que sea usable sobre fondo blanco.
// Colores muy oscuros se aclaran; colores muy claros se oscurecen.
function triadicL(primaryL, offset = 0) {
  const base = primaryL < 40 ? 58 : primaryL > 65 ? 42 : 52
  return Math.max(35, Math.min(68, base + offset))
}

/**
 * @param {string} primaryHex — color principal del negocio (ej. "#006c4e")
 * @returns {Object} variables CSS listas para usar como `style` en un elemento React
 */
export function generateStorePalette(primaryHex) {
  if (!primaryHex || !primaryHex.startsWith('#') || primaryHex.length < 7) return {}

  const { h, s, l } = hexToHsl(primaryHex)

  // B: triádico secundario (H + 120°) — precios y badges de stock
  const bH = (h + 120) % 360
  const bS = Math.max(52, Math.min(78, s + 5))
  const bL = triadicL(l)

  // C: triádico terciario (H + 240°) — íconos de confianza y decorativos
  const cH = (h + 240) % 360
  const cS = Math.max(45, Math.min(72, s))
  const cL = triadicL(l, 4)   // ligeramente más claro que B = menos protagonismo

  // Derivados neutros del hue primario (fondos y texto)
  const bgS = Math.min(s, 14)

  return {
    '--store-accent':        primaryHex,
    '--store-on-accent':     contrastText(l),
    '--store-bg':            hslToHex(h, bgS, 97),
    '--store-surface':       hslToHex(h, Math.min(s, 8), 100),
    '--store-border':        hslToHex(h, bgS, 88),
    '--store-muted':         hslToHex(h, 10, 50),
    '--store-ink':           hslToHex(h, Math.min(s, 20), 10),
    // B — triádico secundario
    '--store-highlight':     hslToHex(bH, bS, bL),
    '--store-on-highlight':  contrastText(bL),
    // C — triádico terciario
    '--store-third':         hslToHex(cH, cS, cL),
    '--store-on-third':      contrastText(cL),
  }
}
