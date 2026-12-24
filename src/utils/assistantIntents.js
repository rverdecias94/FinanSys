/**
 * Detector de intenciones del Asistente del Copiloto (fase 1, sin IA).
 *
 * Reconoce las preguntas frecuentes por palabras clave y devuelve
 * { intent, params }. Si duda, devuelve null y la pregunta sigue a la IA.
 * Regla de oro: es preferible no reconocer una pregunta a responder otra.
 */

export const ASSISTANT_INTENTS = [
  'saldo_caja',
  'movimientos_mes',
  'me_deben',
  'debo',
  'stock_bajo',
  'actividad_reciente',
  'me_alcanza',
]

export const KNOWN_CURRENCIES = ['USD', 'CUP', 'MLC', 'EUR', 'MXN', 'CAD']

const CURRENCY_WORDS = {
  dolar: 'USD',
  dolares: 'USD',
  euro: 'EUR',
  euros: 'EUR',
}

export const MONTH_NAMES = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
]

const MONTH_ALIASES = { setiembre: 9 }

/** Palabras que señalan hipótesis, consejo o análisis: eso lo resuelve la IA. */
const OPEN_QUESTION_RE =
  /\b(si|supon\w*|que pasa|pasaria|deberia|recomiend\w*|aconsej\w*|consejo\w*|como (puedo|hago|mejoro|reduzco|aumento)|por que|porque|ayudame|analiza\w*|explica\w*|predic\w*|proyect\w*|tendencia)\b/

/**
 * Tras "en / de / por / para", solo se aceptan estas palabras. Cualquier otra
 * ("en comida", "de alquiler", "de arroz") significa que la pregunta es más
 * concreta de lo que este detector sabe responder.
 */
const ALLOWED_AFTER_PREPOSITION = new Set([
  ...MONTH_NAMES, 'setiembre',
  'este', 'esta', 'el', 'la', 'lo', 'los', 'las', 'mi', 'mis', 'nuestra', 'nuestro',
  'total', 'mes', 'ano', 'moneda', 'monedas', 'caja', 'cajas', 'hoy', 'ahora',
  'usd', 'cup', 'mlc', 'eur', 'mxn', 'cad', 'dolares', 'euros', 'pesos',
  'auditoria', 'bitacora', 'actividad', 'stock', 'cobrar', 'pagar', 'vencer',
  'clientes', 'proveedores',
])

/** Minúsculas, sin acentos ni signos; conserva separadores dentro de números. */
export function normalizeText(text) {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/(^|\D)[.,]/g, '$1 ')
    .replace(/[.,](?!\d)/g, ' ')
    .replace(/[¿?¡!;:()"'«»\-–—/]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** "1.500" → 1500 · "1,500.50" → 1500.5 · "1500,5" → 1500.5 · "2 mil" → 2000 */
export function parseNumber(raw) {
  let s = String(raw || '').trim()
  if (!s) return null
  const hasDot = s.includes('.')
  const hasComma = s.includes(',')
  if (hasDot && hasComma) {
    const decimalSep = s.lastIndexOf('.') > s.lastIndexOf(',') ? '.' : ','
    const thousandsSep = decimalSep === '.' ? ',' : '.'
    s = s.split(thousandsSep).join('').replace(decimalSep, '.')
  } else if (hasDot || hasComma) {
    const sep = hasDot ? '.' : ','
    const parts = s.split(sep)
    const thousands = parts.length > 2 || (parts.length === 2 && parts[1].length === 3)
    s = thousands ? parts.join('') : parts.join('.')
  }
  const n = Number(s)
  return Number.isFinite(n) ? n : null
}

/** Montos de la frase (sin contar años como "2026" junto a un mes o "año"). */
export function parseAmounts(norm) {
  const out = []
  const re = /(\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)(\s*mil\b)?/g
  let m
  while ((m = re.exec(norm)) !== null) {
    const before = norm.slice(0, m.index)
    const value = parseNumber(m[1])
    if (value == null) continue
    const looksLikeYear = /^(19|20)\d{2}$/.test(m[1]) &&
      new RegExp(`\\b(${MONTH_NAMES.join('|')}|setiembre|ano)\\s+(de\\s+|del\\s+)?$`).test(before)
    if (looksLikeYear) continue
    out.push(m[2] ? value * 1000 : value)
  }
  return out
}

/** Primera moneda mencionada (código o palabra), o null. */
export function parseCurrency(norm) {
  const found = []
  for (const code of KNOWN_CURRENCIES) {
    const idx = norm.search(new RegExp(`\\b${code.toLowerCase()}\\b`))
    if (idx >= 0) found.push({ code, idx })
  }
  for (const [word, code] of Object.entries(CURRENCY_WORDS)) {
    const idx = norm.search(new RegExp(`\\b${word}\\b`))
    if (idx >= 0) found.push({ code, idx })
  }
  if (!found.length) return null
  const codes = new Set(found.map((f) => f.code))
  if (codes.size > 1) return { multiple: true }
  return { code: found[0].code }
}

function monthsMentioned(norm) {
  const list = []
  MONTH_NAMES.forEach((name, i) => {
    if (new RegExp(`\\b${name}\\b`).test(norm)) list.push(i + 1)
  })
  for (const [alias, month] of Object.entries(MONTH_ALIASES)) {
    if (new RegExp(`\\b${alias}\\b`).test(norm) && !list.includes(month)) list.push(month)
  }
  return list
}

/**
 * Periodo mensual de la frase: { year, month } o null.
 * Un mes sin año y posterior al actual se entiende como del año pasado.
 */
export function parsePeriod(norm, now = new Date()) {
  const curYear = now.getFullYear()
  const curMonth = now.getMonth() + 1
  const months = monthsMentioned(norm)
  const relCurrent = /\b(este mes|mes actual|en lo que va de mes|lo que va del mes)\b/.test(norm)
  const relPrev = /\b(mes pasado|mes anterior)\b/.test(norm)

  const kinds = (months.length ? 1 : 0) + (relCurrent ? 1 : 0) + (relPrev ? 1 : 0)
  if (kinds !== 1 || months.length > 1) return null

  if (relCurrent) return { year: curYear, month: curMonth }
  if (relPrev) {
    return curMonth === 1 ? { year: curYear - 1, month: 12 } : { year: curYear, month: curMonth - 1 }
  }

  const month = months[0]
  const years = [...norm.matchAll(/\b(19|20)\d{2}\b/g)].map((m) => Number(m[0]))
  if (years.length > 1) return null
  let year
  if (years.length === 1) year = years[0]
  else if (/\bano pasado\b/.test(norm)) year = curYear - 1
  else year = month > curMonth ? curYear - 1 : curYear
  return { year, month }
}

/** true si tras "en/de/por/para" aparece algo que este detector no sabe filtrar. */
function hasUnknownQualifier(norm) {
  const re = /\b(?:en|de|por|para)\s+([a-z0-9]+)/g
  let m
  while ((m = re.exec(norm)) !== null) {
    const word = m[1]
    if (ALLOWED_AFTER_PREPOSITION.has(word)) continue
    if (/^(19|20)\d{2}$/.test(word)) continue
    return true
  }
  return false
}

// ── Detectores por intención ────────────────────────────────────────────────

function detectAffordability(norm) {
  if (!/\b(me alcanza\w*|nos alcanza\w*|alcanzan|me da para|puedo pagar|puedo permitirme)\b/.test(norm)) return null
  const amounts = parseAmounts(norm)
  if (amounts.length !== 1 || amounts[0] <= 0) return null
  const cur = parseCurrency(norm)
  if (!cur || cur.multiple) return null
  return { intent: 'me_alcanza', params: { amount: amounts[0], currency: cur.code } }
}

function detectLowStock(norm) {
  if (/\besta agotad/.test(norm)) return null
  const direct = /\b(stock bajo|bajo stock|bajos? de stock|poco stock|sin stock|stock minimo|existencias bajas|inventario bajo)\b/.test(norm)
  const indirect =
    /\b(agotad\w*|por agotarse|reponer|se (esta |estan )?acaband\w*)\b/.test(norm) &&
    /\b(productos|articulos|que|cuales|lista)\b/.test(norm)
  if (!direct && !indirect) return null
  return { intent: 'stock_bajo', params: {} }
}

function detectActivity(norm) {
  if (!/\b(auditoria|bitacora|registro de actividad|actividad reciente|ultima actividad|que paso hoy|que ha pasado|que se hizo hoy|movimientos del equipo)\b/.test(norm)) return null
  if (/\bquien\b/.test(norm)) return null
  return { intent: 'actividad_reciente', params: { onlyToday: /\bhoy\b/.test(norm) } }
}

const ACCOUNTS_GUARD_RE = /\b(quien|quienes|cuales|cual|desde cuando|mas antigu\w*|cobro|cobrar el|%|porcent\w*)\b/

function detectReceivables(norm) {
  if (!/\b(me deben|nos deben|por cobrar|cuentas a cobrar|cxc|deudores|me adeudan)\b/.test(norm)) return null
  if (ACCOUNTS_GUARD_RE.test(norm) || /%/.test(norm)) return null
  if (parseAmounts(norm).length) return null
  if (hasUnknownQualifier(norm)) return null
  return { intent: 'me_deben', params: {} }
}

function detectPayables(norm) {
  if (!/\b(por pagar|cxp|cuanto debo|cuanto debemos|cuanto le debo|cuanto les debo)\b/.test(norm)) return null
  if (ACCOUNTS_GUARD_RE.test(norm)) return null
  if (parseAmounts(norm).length) return null
  if (hasUnknownQualifier(norm)) return null
  return { intent: 'debo', params: {} }
}

const MOVES_GUARD_RE =
  /\b(categor\w*|compar\w*|promedio|diferencia|vs|versus|mas que|menos que|cliente\w*|proveedor\w*|producto\w*|hoy|ayer|semana\w*|dia|dias|ganancia\w*|utilidad\w*|beneficio\w*|margen|neto|cuantas|cuantos|mayor|menor|top|principal\w*|pendiente\w*|por pagar|por cobrar|debo|deben|vencid\w*|alquiler|servicios|transporte|alimentacion|tecnologia|marketing|nomina|impuestos|mantenimiento|suministros|seguros|otros)\b/

function detectMonthlyMoves(norm, now) {
  const income = /\b(factur\w*|ingres\w*|vend\w*|ventas?|cobre|cobramos|entro|entraron)\b/.test(norm)
  const expense = /\b(gast\w*|egres\w*|pague|pagamos|salio|salieron)\b/.test(norm)
  if (!income && !expense) return null
  if (MOVES_GUARD_RE.test(norm)) return null
  if (parseAmounts(norm).length) return null
  if (hasUnknownQualifier(norm)) return null
  const period = parsePeriod(norm, now)
  if (!period) return null
  const cur = parseCurrency(norm)
  if (cur?.multiple) return null
  return {
    intent: 'movimientos_mes',
    params: {
      year: period.year,
      month: period.month,
      kind: income && expense ? 'both' : income ? 'income' : 'expense',
      currency: cur?.code || null,
    },
  }
}

const BALANCE_GUARD_RE =
  /\b(voy a tener|tendre|tendria|quedara|quedaria|fin de mes|proxim\w*|dentro de|semana\w*|banco\w*|tarjeta\w*|efectivo|transferencia\w*|cuenta|cuentas|stock|producto\w*|almacen|inventario|deben|debo)\b/

function hasBalanceTrigger(norm) {
  return /\b(saldo|en caja|la caja|mi caja|disponible)\b/.test(norm) ||
    /\bcuanto (dinero |plata )?(tengo|hay|tenemos|me queda|nos queda)\b/.test(norm)
}

function detectBalance(norm) {
  if (!hasBalanceTrigger(norm)) return null
  if (BALANCE_GUARD_RE.test(norm)) return null
  if (monthsMentioned(norm).length || /\bmes\b/.test(norm)) return null
  if (parseAmounts(norm).length) return null
  if (hasUnknownQualifier(norm)) return null
  const cur = parseCurrency(norm)
  if (cur?.multiple) return null
  return { intent: 'saldo_caja', params: { currency: cur?.code || null } }
}

/**
 * @param {string} text pregunta del usuario
 * @param {{ now?: Date }} [opts]
 * @returns {{ intent: string, params: object } | null}
 */
export function detectIntent(text, opts = {}) {
  const now = opts.now || new Date()
  const norm = normalizeText(text)
  if (!norm || norm.length > 160) return null
  if (OPEN_QUESTION_RE.test(norm)) return null

  const affordability = detectAffordability(norm)
  if (affordability) return affordability

  const matches = [
    detectLowStock(norm),
    detectActivity(norm),
    detectReceivables(norm),
    detectPayables(norm),
    detectMonthlyMoves(norm, now),
    detectBalance(norm),
  ].filter(Boolean)

  // Dos intenciones a la vez ("¿cuánto tengo y cuánto me deben?") → mejor la IA.
  if (matches.length !== 1) return null
  const [match] = matches
  if (match.intent !== 'saldo_caja' && hasBalanceTrigger(norm) &&
    ['me_deben', 'debo', 'movimientos_mes'].includes(match.intent)) return null
  return match
}

// ── Fase 2: validar lo que devuelve la IA ───────────────────────────────────

const PARAM_KINDS = new Set(['income', 'expense', 'both'])

function validCurrency(c) {
  const code = String(c || '').toUpperCase()
  return KNOWN_CURRENCIES.includes(code) ? code : null
}

/**
 * Comprueba la intención que propone la IA y limpia sus parámetros.
 * Cualquier cosa fuera de la lista cerrada se convierte en null.
 * @param {unknown} raw { intent, params }
 * @returns {{ intent: string, params: object } | null}
 */
export function validateIntent(raw) {
  if (!raw || typeof raw !== 'object') return null
  const intent = String(raw.intent || '')
  if (!ASSISTANT_INTENTS.includes(intent)) return null
  const p = raw.params && typeof raw.params === 'object' ? raw.params : {}

  switch (intent) {
    case 'saldo_caja': {
      if (p.currency != null && !validCurrency(p.currency)) return null
      return { intent, params: { currency: p.currency != null ? validCurrency(p.currency) : null } }
    }
    case 'movimientos_mes': {
      const year = Number(p.year)
      const month = Number(p.month)
      if (!Number.isInteger(year) || year < 2000 || year > 2100) return null
      if (!Number.isInteger(month) || month < 1 || month > 12) return null
      if (!PARAM_KINDS.has(p.kind)) return null
      if (p.currency != null && !validCurrency(p.currency)) return null
      return {
        intent,
        params: { year, month, kind: p.kind, currency: p.currency != null ? validCurrency(p.currency) : null },
      }
    }
    case 'me_alcanza': {
      const amount = Number(p.amount)
      const currency = validCurrency(p.currency)
      if (!Number.isFinite(amount) || amount <= 0 || !currency) return null
      return { intent, params: { amount, currency } }
    }
    case 'actividad_reciente':
      return { intent, params: { onlyToday: p.onlyToday === true } }
    default:
      return { intent, params: {} }
  }
}

/**
 * Segunda red de seguridad: aunque la IA proponga una intención, se descarta
 * si la frase trae algo que esa respuesta no tiene en cuenta (una categoría,
 * un cliente concreto, una comparación, un día…). Mejor la IA que una cifra mal.
 */
export function intentFitsQuestion(match, text) {
  if (!match) return false
  const norm = normalizeText(text)
  if (OPEN_QUESTION_RE.test(norm)) return false
  switch (match.intent) {
    case 'movimientos_mes':
      return !MOVES_GUARD_RE.test(norm) && !hasUnknownQualifier(norm) && parseAmounts(norm).length === 0
    case 'saldo_caja':
      return !BALANCE_GUARD_RE.test(norm) && parseAmounts(norm).length === 0 &&
        monthsMentioned(norm).length === 0 && !/\bmes\b/.test(norm)
    case 'me_deben':
    case 'debo':
      return !ACCOUNTS_GUARD_RE.test(norm) && !/\b(me|nos|le|les) debe\b/.test(norm) && !hasUnknownQualifier(norm)
    case 'stock_bajo':
      return !/\besta agotad/.test(norm)
    case 'actividad_reciente':
      return !/\bquien\b/.test(norm)
    case 'me_alcanza':
      return parseAmounts(norm).length <= 1
    default:
      return false
  }
}
