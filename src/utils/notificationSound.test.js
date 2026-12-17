import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// Web Audio falso: el estado inicial lo fija cada test (suspended = autoplay bloqueado).
function installFakeAudio(initialState = 'suspended') {
  const created = []
  class FakeCtx {
    constructor() {
      this.state = initialState
      this.currentTime = 0
      this.destination = {}
      created.push(this)
    }
    resume() {
      // Como el navegador: solo se desbloquea si ya hubo un gesto del usuario.
      if (globalThis.__gesture) this.state = 'running'
      return Promise.resolve()
    }
    createOscillator() {
      return { type: '', frequency: {}, connect: (n) => n, start() {}, stop() {} }
    }
    createGain() {
      return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect: (n) => n }
    }
  }
  window.AudioContext = FakeCtx
  return created
}

async function load() {
  vi.resetModules()
  return import('./notificationSound')
}

describe('notificationSound', () => {
  beforeEach(() => {
    localStorage.clear()
    globalThis.__gesture = false
  })
  afterEach(() => {
    delete window.AudioContext
  })

  it('apagado por defecto y la caché es por usuario', async () => {
    const s = await load()
    expect(s.isSoundEnabled()).toBe(false)
    s.setSoundEnabled(true, 'u1')
    expect(s.isSoundEnabled()).toBe(true)
    expect(s.readSoundCache('u1')).toBe(true)
    expect(s.readSoundCache('u2')).toBe(false)
    expect(s.hydrateSoundFromCache('u2')).toBe(false)
    expect(s.isSoundEnabled()).toBe(false)
    expect(s.hydrateSoundFromCache('u1')).toBe(true)
  })

  it('si no hay clave del usuario, lee la clave vieja del dispositivo', async () => {
    localStorage.setItem('gestia:notification-sound', '1')
    const s = await load()
    expect(s.readSoundCache('u1')).toBe(true)
    s.setSoundEnabled(true, 'u1')
    expect(localStorage.getItem('gestia:notification-sound')).toBeNull()
    expect(localStorage.getItem('gestia:notification-sound:u1')).toBe('1')
  })

  it('con el audio bloqueado no suena (y no rompe)', async () => {
    installFakeAudio('suspended')
    const s = await load()
    expect(await s.playNotificationSound()).toBe(false)
  })

  it('si resume() se queda pendiente (Chrome sin gesto) no se cuelga ni suena tarde', async () => {
    const created = installFakeAudio('suspended')
    const s = await load()
    // resume() que no se resuelve nunca, como en Chrome antes del primer clic
    window.AudioContext.prototype.resume = () => new Promise(() => {})
    vi.useFakeTimers()
    const p = s.playNotificationSound()
    await vi.advanceTimersByTimeAsync(400)
    expect(await p).toBe(false)
    expect(created[0].state).toBe('suspended')
    vi.useRealTimers()
  })

  it('suena si el audio está desbloqueado y el antirrebote evita el doble tañido', async () => {
    installFakeAudio('running')
    const s = await load()
    expect(await s.playNotificationSound()).toBe(true)
    expect(await s.playNotificationSound()).toBe(false) // campana + tarjeta casi a la vez
  })

  it('playNotificationSoundIfEnabled respeta el interruptor', async () => {
    installFakeAudio('running')
    const s = await load()
    expect(await s.playNotificationSoundIfEnabled()).toBe(false)
    s.setSoundEnabled(true)
    expect(await s.playNotificationSoundIfEnabled()).toBe(true)
  })

  it('el primer gesto en cualquier parte desbloquea el audio y quita los escuchas', async () => {
    const created = installFakeAudio('suspended')
    const s = await load()
    const remove = s.installAudioUnlock()
    expect(created).toHaveLength(0) // nada se crea hasta el gesto

    globalThis.__gesture = true
    window.dispatchEvent(new Event('pointerdown'))
    await Promise.resolve()
    await Promise.resolve()
    expect(created).toHaveLength(1)
    expect(created[0].state).toBe('running')
    expect(await s.playNotificationSound()).toBe(true)

    // Ya desbloqueado: otro gesto no crea nada más
    window.dispatchEvent(new Event('keydown'))
    expect(created).toHaveLength(1)
    remove()
  })

  it('installAudioUnlock es idempotente', async () => {
    const created = installFakeAudio('suspended')
    const s = await load()
    const a = s.installAudioUnlock()
    const b = s.installAudioUnlock()
    globalThis.__gesture = true
    window.dispatchEvent(new Event('touchstart'))
    await Promise.resolve()
    await Promise.resolve()
    expect(created).toHaveLength(1)
    a(); b()
  })
})
