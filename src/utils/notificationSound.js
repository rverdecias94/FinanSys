/**
 * Sonido opcional de las notificaciones (Web Audio, sin archivos).
 * - APAGADO por defecto; se guarda por dispositivo en localStorage.
 * - Los navegadores bloquean el audio hasta que el usuario interactúa con la página:
 *   si el contexto no arranca (autoplay), se omite en silencio.
 */

const KEY = 'gestia:notification-sound'

export function isSoundEnabled() {
  try {
    return localStorage.getItem(KEY) === '1'
  } catch {
    return false
  }
}

export function setSoundEnabled(on) {
  try {
    localStorage.setItem(KEY, on ? '1' : '0')
  } catch {
    // almacenamiento no disponible
  }
}

let ctx = null

function getContext() {
  if (ctx) return ctx
  const Ctor = typeof window !== 'undefined' ? window.AudioContext || window.webkitAudioContext : null
  if (!Ctor) return null
  try {
    ctx = new Ctor()
  } catch {
    ctx = null
  }
  return ctx
}

/** Dos notas suaves (campanilla corta). Devuelve true si llegó a sonar. */
export async function playNotificationSound() {
  const audio = getContext()
  if (!audio) return false
  try {
    if (audio.state === 'suspended') await audio.resume()
    if (audio.state !== 'running') return false // autoplay bloqueado
    const start = audio.currentTime + 0.01
    ;[
      { f: 880, at: 0 },
      { f: 1318.5, at: 0.12 },
    ].forEach(({ f, at }) => {
      const osc = audio.createOscillator()
      const gain = audio.createGain()
      osc.type = 'sine'
      osc.frequency.value = f
      gain.gain.setValueAtTime(0.0001, start + at)
      gain.gain.exponentialRampToValueAtTime(0.16, start + at + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.0001, start + at + 0.28)
      osc.connect(gain).connect(audio.destination)
      osc.start(start + at)
      osc.stop(start + at + 0.3)
    })
    return true
  } catch {
    return false
  }
}

/** Llamar tras un gesto del usuario (p. ej. al activar el switch) para desbloquear el audio. */
export function unlockNotificationAudio() {
  const audio = getContext()
  if (audio && audio.state === 'suspended') audio.resume().catch(() => {})
}
