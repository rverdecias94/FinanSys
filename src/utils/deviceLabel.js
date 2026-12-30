// Etiqueta legible «SO · Navegador» a partir del user agent, para la lista de dispositivos.
// El orden importa: casi todos los navegadores se anuncian también como Chrome o Safari.
const SYSTEMS = [
  ['iPhone', /iPhone|iPod/],
  ['iPad', /iPad/],
  ['Android', /Android/], // antes que Linux
  ['Windows', /Windows/],
  ['Mac', /Macintosh/],
  ['ChromeOS', /CrOS/],
  ['Linux', /Linux/],
]

const BROWSERS = [
  ['Edge', /Edg(e|A|iOS)?\//],
  ['Opera', /OPR\/|OPiOS\/|Opera/],
  ['Samsung Internet', /SamsungBrowser\//],
  ['Firefox', /Firefox\/|FxiOS\//],
  ['Chrome', /Chrome\/|CriOS\/|Chromium\//],
  ['Safari', /Safari\//],
]

const match = (list, ua) => list.find(([, pattern]) => pattern.test(ua))?.[0]

export function deviceLabel(userAgent) {
  const ua = String(userAgent || '')
  return [match(SYSTEMS, ua), match(BROWSERS, ua)].filter(Boolean).join(' · ') || 'Dispositivo'
}
