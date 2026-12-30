import { describe, it, expect } from 'vitest'
import { deviceLabel } from './deviceLabel'

const WEBKIT = 'AppleWebKit/537.36 (KHTML, like Gecko)'
const WIN = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${WEBKIT} Chrome/131.0.0.0 Safari/537.36`
const ANDROID = `Mozilla/5.0 (Linux; Android 10; K) ${WEBKIT}`
const IOS = (device) =>
  `Mozilla/5.0 (${device}; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)`
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)'

describe('deviceLabel', () => {
  it.each([
    ['Windows · Chrome', WIN],
    ['Windows · Edge', `${WIN} Edg/131.0.0.0`],
    ['Windows · Opera', `${WIN} OPR/116.0.0.0`],
    ['Windows · Firefox', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0'],
    ['iPhone · Safari', `${IOS('iPhone')} Version/18.0 Mobile/15E148 Safari/604.1`],
    ['iPhone · Chrome', `${IOS('iPhone')} CriOS/131.0.0.0 Mobile/15E148 Safari/604.1`],
    ['iPhone · Edge', `${IOS('iPhone')} EdgiOS/131.0 Mobile/15E148 Safari/604.1`],
    ['iPhone · Firefox', `${IOS('iPhone')} FxiOS/133.0 Mobile/15E148 Safari/605.1.15`],
    ['iPad · Safari', `${IOS('iPad')} Version/18.0 Mobile/15E148 Safari/604.1`],
    ['Android · Chrome', `${ANDROID} Chrome/131.0.0.0 Mobile Safari/537.36`],
    ['Android · Samsung Internet', `${ANDROID} SamsungBrowser/27.0 Chrome/125.0.0.0 Mobile Safari/537.36`],
    ['Mac · Safari', `${MAC} AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15`],
    ['Linux · Firefox', 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0'],
    ['iPhone', `${IOS('iPhone')} Mobile/15E148`],
  ])('%s', (expected, ua) => {
    expect(deviceLabel(ua)).toBe(expected)
  })

  it('sin datos reconocibles → «Dispositivo»', () => {
    expect(deviceLabel('')).toBe('Dispositivo')
    expect(deviceLabel(undefined)).toBe('Dispositivo')
    expect(deviceLabel('curl/8.0')).toBe('Dispositivo')
  })
})
