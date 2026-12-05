/**
 * Genera una paleta de color completa para la tienda pública
 * a partir del color primario elegido por el dueño.
 *
 * Lógica:
 *  - Primary: el color del dueño (hue H)
 *  - Highlight: complementario (H + 180°) — para precios, CTAs, badges urgentes
 *  - Bg / Surface / Border / Muted / Ink: derivados del mismo hue, muy desaturados
 *    → el fondo tiene un "toque" del color sin ser fuerte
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

function contrastText(l) {
  return l > 58 ? '#1a1a1a' : '#ffffff'
}

/**
 * @param {string} primaryHex — color principal elegido por el dueño (ej. "#006c4e")
 * @returns {Object} variables CSS listas para usar como `style` en un elemento React
 */
export function generateStorePalette(primaryHex) {
  if (!primaryHex || !primaryHex.startsWith('#') || primaryHex.length < 7) return {}

  const { h, s, l } = hexToHsl(primaryHex)

  // Complementario: hue opuesto, saturación alta, luminosidad media
  const accentH = (h + 180) % 360
  const accentS = Math.max(55, Math.min(78, s + 8))
  // Si el primario es muy oscuro, el highlight es más claro; si es muy claro, más oscuro
  const accentL = l < 40 ? 60 : l > 68 ? 40 : 52

  // Para fondos: mismo hue, muy poca saturación, muy claro
  const bgS = Math.min(s, 14)
  const surfaceS = Math.min(s, 8)

  return {
    '--store-accent':         primaryHex,
    '--store-on-accent':      contrastText(l),
    '--store-bg':             hslToHex(h, bgS, 97),
    '--store-surface':        hslToHex(h, surfaceS, 100),
    '--store-border':         hslToHex(h, bgS, 88),
    '--store-muted':          hslToHex(h, 10, 50),
    '--store-ink':            hslToHex(h, Math.min(s, 20), 10),
    '--store-highlight':      hslToHex(accentH, accentS, accentL),
    '--store-on-highlight':   contrastText(accentL),
  }
}
