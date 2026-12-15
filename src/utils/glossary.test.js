// Guard de vocabulario: el texto visible usa un glosario único.
//   · «Movimiento» (no Transacción/Operación) = entrada o salida de dinero.
//   · «Por cobrar» / «Por pagar» (no «Cuentas…») = deudas; «Cuenta de caja» = dónde está el dinero.
//   · «Plantilla y Nómina» (no «Personal») = empleados y sueldos.
// Solo mira literales/JSX de UI: se ignoran comentarios y archivos de test. Los identificadores
// (tablas, columnas, rutas, claves de permiso) no contienen estas palabras en español, así que no chocan.
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const FORBIDDEN = [
  { re: /transacci[oó]n|transacciones/i, use: '«movimiento(s)»' },
  { re: /registrar operaci[oó]n|nueva operaci[oó]n|operaciones? registrad|operaciones? financier/i, use: '«movimiento(s)»' },
  { re: /cuentas por (cobrar|pagar)|cuentas pendientes|nada de cuentas/i, use: '«Por cobrar» / «Por pagar»' },
  { re: /\bPersonal\b/, use: '«Plantilla y Nómina»' },
]

// Excepciones explícitas: archivo (relativo a src/) → motivo.
const FILE_EXCEPTIONS = {
  // Texto legal: «transacciones», «cuentas por cobrar» y «Personal autorizado» son términos de fondo,
  // no nombres de pantalla; no se toca el contenido legal en una pasada de vocabulario.
  'pages/Privacidad.jsx': 'texto legal',
  'pages/Terminos.jsx': 'texto legal',
  // Se guarda como `resource` en audit_logs (dato persistido, histórico en BD), no es UI de pantalla.
  'services/finanzas.js': 'recurso de auditoría persistido en BD',
  'services/auditLogger.js': 'recurso de auditoría persistido en BD',
}

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) walk(p, out)
    else if (/\.(js|jsx)$/.test(e.name) && !/\.test\.(js|jsx)$/.test(e.name)) out.push(p)
  }
  return out
}

function stripComments(code) {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/(^|\s)\/\/.*$/gm, '$1')
}

describe('glosario de interfaz', () => {
  it('no reaparecen términos prohibidos en el texto visible', () => {
    const hits = []
    for (const file of walk(SRC)) {
      const rel = path.relative(SRC, file).split(path.sep).join('/')
      if (FILE_EXCEPTIONS[rel]) continue
      const lines = stripComments(fs.readFileSync(file, 'utf8')).split('\n')
      lines.forEach((line, i) => {
        for (const { re, use } of FORBIDDEN) {
          if (re.test(line)) hits.push(`${rel}:${i + 1} → usa ${use}: ${line.trim().slice(0, 120)}`)
        }
      })
    }
    expect(hits).toEqual([])
  })
})
