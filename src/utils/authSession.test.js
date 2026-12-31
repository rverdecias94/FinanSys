import { describe, it, expect } from 'vitest'
import { getAuthSessionId } from './authSession'

const b64url = (text) =>
  btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const tokenWith = (payload) => `header.${b64url(JSON.stringify(payload))}.signature`

describe('getAuthSessionId', () => {
  it('devuelve el claim session_id', () => {
    const access_token = tokenWith({ sub: 'u1', session_id: 'abc-123' })
    expect(getAuthSessionId({ access_token })).toBe('abc-123')
  })

  it('decodifica base64url (con - y _) y sin relleno', () => {
    const access_token = tokenWith({ x: '>>>???>>>???', session_id: 's-1' })
    expect(access_token.split('.')[1]).toMatch(/[-_]/)
    expect(getAuthSessionId({ access_token })).toBe('s-1')
  })

  it.each([
    ['sin sesión', null],
    ['sesión vacía', {}],
    ['token no texto', { access_token: 42 }],
    ['sin payload', { access_token: 'abc' }],
    ['base64 roto', { access_token: 'a.%%%.c' }],
    ['no es JSON', { access_token: `a.${b64url('hola')}.c` }],
    ['payload null', { access_token: `a.${b64url('null')}.c` }],
    ['sin claim', { access_token: tokenWith({ sub: 'u1' }) }],
    ['claim no texto', { access_token: tokenWith({ session_id: 7 }) }],
  ])('%s → null', (_name, session) => {
    expect(getAuthSessionId(session)).toBeNull()
  })
})
