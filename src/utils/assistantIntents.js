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
  // Fase 3
  'comparar_meses',
  'gastos_por_categoria',
  'convertir',
  'margen',
  'cobro_cxc',
  'proyeccion_caja',
  // Fase 4
  'resumen',
]

/** Intenciones que necesitan datos además del snapshot (ver services/assistantData.js). */
export const INTENTS_WITH_EXTRA_DATA = ['gastos_por_categoria', 'convertir', 'proyeccion_caja']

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

/** Monedas mencionadas en orden de aparición, sin repetir. */
export function parseCurrencies(norm) {
  const found = []
  for (const code of KNOWN_CURRENCIES) {
    const re = new RegExp(`\\b${code.toLowerCase()}\\b`, 'g')
    let m
    while ((m = re.exec(norm)) !== null) found.push({ code, idx: m.index })
  }
  for (const [word, code] of Object.entries(CURRENCY_WORDS)) {
    const re = new RegExp(`\\b${word}\\b`, 'g')
    let m
    while ((m = re.exec(norm)) !== null) found.push({ code, idx: m.index })
  }
  found.sort((a, b) => a.idx - b.idx)
  return [...new Set(found.map((f) => f.code))]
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

/**
 * Todos los periodos mensuales de la frase, en orden (para comparar meses).
 * "marzo de 2025", "febrero", "este mes", "el mes pasado".
 */
export function parsePeriodsList(norm, now = new Date()) {
  const curYear = now.getFullYear()
  const curMonth = now.getMonth() + 1
  const names = [...MONTH_NAMES, 'setiembre']
  const re = new RegExp(
    `\\b(?:(${names.join('|')})(?:\\s+(?:de|del)\\s+(?:ano\\s+)?((?:19|20)\\d{2}|ano pasado))?|(este mes|mes actual)|(mes pasado|mes anterior))\\b`,
    'g',
  )
  const out = []
  let m
  while ((m = re.exec(norm)) !== null) {
    if (m[3]) out.push({ year: curYear, month: curMonth })
    else if (m[4]) out.push(curMonth === 1 ? { year: curYear - 1, month: 12 } : { year: curYear, month: curMonth - 1 })
    else {
      const month = m[1] === 'setiembre' ? 9 : MONTH_NAMES.indexOf(m[1]) + 1
      let year
      if (m[2] === 'ano pasado') year = curYear - 1
      else if (m[2]) year = Number(m[2])
      else year = month > curMonth ? curYear - 1 : curYear
      out.push({ year, month })
    }
  }
  return out
}

function daysUntilMonthEnd(now) {
  const end = new Date(now.getFullYear(), now.getMonth() + 1, 0)
  return Math.max(1, end.getDate() - now.getDate())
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
  if (cur?.multiple) return null
  // Sin moneda: la respuesta pregunta en cuál (ver assistantAnswers).
  return { intent: 'me_alcanza', params: { amount: amounts[0], currency: cur?.code || null } }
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
  const cur = parseCurrency(norm)
  if (cur?.multiple) return null
  if (!period) {
    // Sin mes: se pregunta cuál, salvo que pida un año o un total histórico.
    if (monthsMentioned(norm).length > 1) return null
    if (/\b(ano|anos|anual|historico|siempre|semestre|trimestre|total|desde)\b/.test(norm)) return null
    return {
      intent: 'movimientos_mes',
      params: {
        year: null,
        month: null,
        kind: income && expense ? 'both' : income ? 'income' : 'expense',
        currency: cur?.code || null,
      },
    }
  }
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

// ── Fase 3: nuevas intenciones ──────────────────────────────────────────────

const NUM = '(\\d{1,3}(?:[.,]\\d{3})+(?:[.,]\\d{1,2})?|\\d+(?:[.,]\\d{1,2})?)'

function detectConvert(norm) {
  if (!/\b(conviert\w*|convertir|pasa|pasar|pasame|cambia|cambiar|equivale\w*|cuanto (es|son|serian|seria|salen|sale))\b/.test(norm)) return null
  const amounts = parseAmounts(norm)
  if (amounts.length !== 1 || amounts[0] <= 0) return null
  const codes = parseCurrencies(norm)
  if (codes.length !== 2) return null
  return { intent: 'convertir', params: { amount: amounts[0], from: codes[0], to: codes[1] } }
}

function firstNumberAfter(norm, words) {
  const re = new RegExp(`\\b(?:${words})\\s+(?:a|en|de|por)?\\s*${NUM}`)
  const m = norm.match(re)
  return m ? parseNumber(m[1]) : null
}

function detectMargin(norm) {
  if (!/\b(margen|cuanto (gano|ganaria|le gano|le saco)|ganancia por (unidad|pieza))\b/.test(norm)) return null
  const cost = firstNumberAfter(norm, 'compro|compre|cuesta|costo|me cuesta|me costo|lo pago|pago|compra')
  const price = firstNumberAfter(norm, 'vendo|vendi|venta|vender|vendemos|precio de venta|lo vendo|precio')
  if (cost == null || price == null || cost <= 0 || price <= 0) return null
  const qtyMatch = norm.match(new RegExp(`${NUM}\\s+(?:unidades|unidad|uds|piezas|productos|cajas)\\b`))
  const quantity = qtyMatch ? parseNumber(qtyMatch[1]) : 1
  const cur = parseCurrency(norm)
  if (cur?.multiple) return null
  return { intent: 'margen', params: { cost, price, quantity: quantity || 1, currency: cur?.code || null } }
}

function detectCollectionScenario(norm) {
  if (!/\bcobr\w*\b/.test(norm)) return null
  if (!/\b(vencid\w*|me deben|por cobrar|deuda\w*|pendiente\w*)\b/.test(norm)) return null
  const pm = norm.match(/(\d+(?:[.,]\d+)?)\s*(?:%|por ?ciento)/)
  if (!pm) return null
  const percent = parseNumber(pm[1])
  if (percent == null || percent <= 0 || percent > 100) return null
  const cur = parseCurrency(norm)
  if (cur?.multiple) return null
  return { intent: 'cobro_cxc', params: { percent, currency: cur?.code || null } }
}

function detectProjection(norm, now) {
  if (!/\b(proyecci\w*|proyect\w*|radar|voy a tener|vamos a tener|tendre|tendremos|me va a quedar|quedara|me quedo sin|nos quedamos sin|va a alcanzar|alcanzara|fin de mes)\b/.test(norm)) return null
  if (/\b(si|supon\w*|que pasa)\b/.test(norm)) return null
  if (/\b(stock|producto\w*|inventario|almacen|cliente\w*)\b/.test(norm)) return null
  const withoutDays = norm.replace(/\b\d+\s*(dias|semanas|meses)\b/g, ' ')
  if (parseAmounts(withoutDays).length) return null
  let days = null
  const dm = norm.match(/\b(\d+)\s*dias\b/)
  const wm = norm.match(/\b(\d+)\s*semanas\b/)
  if (dm) days = Number(dm[1])
  else if (wm) days = Number(wm[1]) * 7
  else if (/\bfin de mes\b/.test(norm)) days = daysUntilMonthEnd(now)
  else if (/\b(proxim\w* mes|un mes|este mes)\b/.test(norm)) days = 30
  else if (/\b(proxim\w* semana|una semana|esta semana)\b/.test(norm)) days = 7
  const cur = parseCurrency(norm)
  if (cur?.multiple) return null
  return { intent: 'proyeccion_caja', params: { days, currency: cur?.code || null } }
}

const COMPARE_GUARD_RE =
  /\b(categor\w*|cliente\w*|proveedor\w*|producto\w*|hoy|ayer|semana\w*|dia|dias|ganancia\w*|utilidad\w*|beneficio\w*|neto|por que|porque|alquiler|servicios|transporte|alimentacion|tecnologia|marketing|nomina|impuestos|mantenimiento|suministros|seguros)\b/

function detectCompareMonths(norm, now) {
  if (!/\b(compar\w*|vs|versus|frente a|contra|diferencia)\b/.test(norm) && !/\b(mas|menos)\b.*\bque\b/.test(norm)) return null
  if (COMPARE_GUARD_RE.test(norm)) return null
  if (parseAmounts(norm).length) return null
  const periods = parsePeriodsList(norm, now)
  if (periods.length !== 2) return null
  const [a, b] = periods
  if (a.year === b.year && a.month === b.month) return null
  const income = /\b(factur\w*|ingres\w*|vend\w*|ventas?|cobre|entro|entraron)\b/.test(norm)
  const expense = /\b(gast\w*|egres\w*|pague|salio|salieron)\b/.test(norm)
  const cur = parseCurrency(norm)
  if (cur?.multiple) return null
  return {
    intent: 'comparar_meses',
    params: { a, b, kind: income && !expense ? 'income' : expense && !income ? 'expense' : 'both', currency: cur?.code || null },
  }
}

function detectByCategory(norm, now) {
  const trigger =
    /\b(por categoria|categorias|que categoria|en que (gaste|gastamos|se me fue|se nos fue|se fue|se va)|donde (gaste|se fue|se me fue)|en que se (me )?va el dinero)\b/.test(norm)
  if (!trigger) return null
  if (parseAmounts(norm).length) return null
  if (/\b(cliente\w*|proveedor\w*|producto\w*|compar\w*|hoy|ayer|semana\w*)\b/.test(norm)) return null
  const months = parsePeriodsList(norm, now)
  if (months.length > 1) return null
  const period = months[0] || { year: now.getFullYear(), month: now.getMonth() + 1 }
  const income = /\b(factur\w*|ingres\w*|vend\w*|ventas?|entro|entraron)\b/.test(norm)
  const expense = /\b(gast\w*|egres\w*|se (me |nos )?fue|se va|dinero)\b/.test(norm)
  const kind = income && !expense ? 'income' : 'expense'
  return { intent: 'gastos_por_categoria', params: { year: period.year, month: period.month, kind } }
}

function detectSummary(norm) {
  const trigger =
    /\b(resumen|resumeme|panorama|estado general|situacion general)\b/.test(norm) ||
    (/\b(como (va|esta|anda|vamos|estamos)|que tal (va|esta))\b/.test(norm) &&
      /\b(negocio|empresa|todo|cuentas|finanzas|caja|mes)\b/.test(norm))
  if (!trigger) return null
  if (/\b(auditoria|bitacora|actividad|cliente\w*|proveedor\w*|producto\w*|categor\w*)\b/.test(norm)) return null
  if (parseAmounts(norm).length) return null
  return { intent: 'resumen', params: {} }
}

// ── Seguimientos ("¿y el mes anterior?", "¿y en CUP?") ───────────────────────

const FOLLOWABLE = new Set([
  'saldo_caja', 'movimientos_mes', 'gastos_por_categoria', 'me_deben', 'debo',
  'me_alcanza', 'cobro_cxc', 'proyeccion_caja', 'comparar_meses',
])

function shiftMonth({ year, month }, delta) {
  const d = new Date(year, month - 1 + delta, 1)
  return { year: d.getFullYear(), month: d.getMonth() + 1 }
}

/**
 * Completa una pregunta corta usando la intención anterior.
 * @param {string} text
 * @param {{ intent: string, params: object } | null} last
 */
export function detectFollowUp(text, last, opts = {}) {
  if (!last || !FOLLOWABLE.has(last.intent)) return null
  const now = opts.now || new Date()
  const norm = normalizeText(text)
  if (!norm) return null
  const words = norm.split(' ')
  if (!(words[0] === 'y' || words[0] === 'e' || words.length <= 5)) return null
  if (OPEN_QUESTION_RE.test(norm)) return null

  const params = { ...(last.params || {}) }
  let intent = last.intent
  let changed = false

  // Cambio entre lo que me deben y lo que debo
  if (intent === 'me_deben' && /\b(debo|debemos|por pagar|proveedores)\b/.test(norm)) {
    return { intent: 'debo', params: {} }
  }
  if (intent === 'debo' && /\b(me deben|nos deben|por cobrar|clientes)\b/.test(norm)) {
    return { intent: 'me_deben', params: {} }
  }

  // Periodo
  if (['movimientos_mes', 'gastos_por_categoria'].includes(intent) && params.year && params.month) {
    if (/\b(mes anterior|mes pasado|el anterior)\b/.test(norm)) {
      Object.assign(params, shiftMonth(params, -1)); changed = true
    } else if (/\b(mes siguiente|mes despues|el siguiente)\b/.test(norm)) {
      Object.assign(params, shiftMonth(params, 1)); changed = true
    } else {
      const periods = parsePeriodsList(norm, now)
      if (periods.length === 1 && (periods[0].year !== params.year || periods[0].month !== params.month)) {
        Object.assign(params, periods[0]); changed = true
      }
    }
  }
  if (intent === 'proyeccion_caja') {
    const dm = norm.match(/\b(\d+)\s*dias\b/)
    if (dm) { params.days = Number(dm[1]); changed = true }
  }

  // Tipo (ingresos / gastos)
  if (['movimientos_mes', 'comparar_meses', 'gastos_por_categoria'].includes(intent)) {
    const income = /\b(ingres\w*|factur\w*|ventas?|vendi\w*|entradas?)\b/.test(norm)
    const expense = /\b(gast\w*|egres\w*|salidas?)\b/.test(norm)
    if (income !== expense) {
      const kind = income ? 'income' : 'expense'
      if (params.kind !== kind) { params.kind = kind; changed = true }
    } else if (income && expense && intent !== 'gastos_por_categoria') {
      if (params.kind !== 'both') { params.kind = 'both'; changed = true }
    }
  }

  // Moneda
  if (['saldo_caja', 'movimientos_mes', 'me_alcanza', 'cobro_cxc', 'comparar_meses', 'proyeccion_caja'].includes(intent)) {
    const codes = parseCurrencies(norm)
    if (codes.length === 1 && params.currency !== codes[0]) { params.currency = codes[0]; changed = true }
  }

  // Otro monto para "¿me alcanza?" ("¿y 500?")
  if (intent === 'me_alcanza') {
    const amounts = parseAmounts(norm)
    if (amounts.length === 1 && amounts[0] > 0 && amounts[0] !== params.amount) { params.amount = amounts[0]; changed = true }
  }

  return changed ? { intent, params } : null
}

/**
 * @param {string} text pregunta del usuario
 * @param {{ now?: Date, lastIntent?: { intent: string, params: object } }} [opts]
 * @returns {{ intent: string, params: object } | null}
 */
export function detectIntent(text, opts = {}) {
  const now = opts.now || new Date()
  const norm = normalizeText(text)
  if (!norm || norm.length > 160) return null

  // Calculadoras: frases con números concretos (pueden llevar "si…").
  const calculators = [
    detectAffordability(norm),
    detectConvert(norm),
    detectMargin(norm),
    detectCollectionScenario(norm),
  ].filter(Boolean)
  if (calculators.length === 1) return calculators[0]
  if (calculators.length > 1) return null

  const projection = detectProjection(norm, now)
  if (projection) return projection

  if (OPEN_QUESTION_RE.test(norm)) return null

  const compare = detectCompareMonths(norm, now)
  if (compare) return compare
  const byCategory = detectByCategory(norm, now)
  if (byCategory) return byCategory

  const matches = [
    detectSummary(norm),
    detectLowStock(norm),
    detectActivity(norm),
    detectReceivables(norm),
    detectPayables(norm),
    detectMonthlyMoves(norm, now),
    detectBalance(norm),
  ].filter(Boolean)

  // Dos intenciones a la vez ("¿cuánto tengo y cuánto me deben?") → mejor la IA.
  if (matches.length > 1) return null
  if (matches.length === 0) return opts.lastIntent ? detectFollowUp(text, opts.lastIntent, { now }) : null
  const [match] = matches
  if (match.intent === 'movimientos_mes' && match.params.year == null && opts.lastIntent) {
    const follow = detectFollowUp(text, opts.lastIntent, { now })
    if (follow) return follow
  }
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
      if (!Number.isFinite(amount) || amount <= 0) return null
      if (p.currency != null && !validCurrency(p.currency)) return null
      return { intent, params: { amount, currency: p.currency != null ? validCurrency(p.currency) : null } }
    }
    case 'actividad_reciente':
      return { intent, params: { onlyToday: p.onlyToday === true } }
    case 'comparar_meses': {
      const a = validPeriod(p.a)
      const b = validPeriod(p.b)
      if (!a || !b || (a.year === b.year && a.month === b.month)) return null
      const kind = PARAM_KINDS.has(p.kind) ? p.kind : 'both'
      if (p.currency != null && !validCurrency(p.currency)) return null
      return { intent, params: { a, b, kind, currency: p.currency != null ? validCurrency(p.currency) : null } }
    }
    case 'gastos_por_categoria': {
      const period = validPeriod(p)
      if (!period) return null
      return { intent, params: { ...period, kind: p.kind === 'income' ? 'income' : 'expense' } }
    }
    case 'convertir': {
      const amount = Number(p.amount)
      const from = validCurrency(p.from)
      const to = validCurrency(p.to)
      if (!Number.isFinite(amount) || amount <= 0 || !from || !to || from === to) return null
      return { intent, params: { amount, from, to } }
    }
    case 'margen': {
      const cost = Number(p.cost)
      const price = Number(p.price)
      const quantity = p.quantity == null ? 1 : Number(p.quantity)
      if (!(cost > 0) || !(price > 0) || !(quantity > 0)) return null
      if (p.currency != null && !validCurrency(p.currency)) return null
      return { intent, params: { cost, price, quantity, currency: p.currency != null ? validCurrency(p.currency) : null } }
    }
    case 'cobro_cxc': {
      const percent = Number(p.percent)
      if (!(percent > 0) || percent > 100) return null
      if (p.currency != null && !validCurrency(p.currency)) return null
      return { intent, params: { percent, currency: p.currency != null ? validCurrency(p.currency) : null } }
    }
    case 'proyeccion_caja': {
      const days = p.days == null ? null : Number(p.days)
      if (days != null && (!Number.isInteger(days) || days < 1 || days > 365)) return null
      if (p.currency != null && !validCurrency(p.currency)) return null
      return { intent, params: { days, currency: p.currency != null ? validCurrency(p.currency) : null } }
    }
    default:
      return { intent, params: {} }
  }
}

function validPeriod(p) {
  if (!p || typeof p !== 'object') return null
  const year = Number(p.year)
  const month = Number(p.month)
  if (!Number.isInteger(year) || year < 2000 || year > 2100) return null
  if (!Number.isInteger(month) || month < 1 || month > 12) return null
  return { year, month }
}

/**
 * Segunda red de seguridad: aunque la IA proponga una intención, se descarta
 * si la frase trae algo que esa respuesta no tiene en cuenta (una categoría,
 * un cliente concreto, una comparación, un día…). Mejor la IA que una cifra mal.
 */
export function intentFitsQuestion(match, text) {
  if (!match) return false
  const norm = normalizeText(text)
  const calculator = ['me_alcanza', 'convertir', 'margen', 'cobro_cxc'].includes(match.intent)
  if (!calculator && match.intent !== 'proyeccion_caja' && OPEN_QUESTION_RE.test(norm)) return false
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
    case 'comparar_meses':
      return !COMPARE_GUARD_RE.test(norm)
    case 'gastos_por_categoria':
      return !/\b(cliente\w*|proveedor\w*|producto\w*|compar\w*|hoy|ayer|semana\w*)\b/.test(norm)
    case 'convertir':
      return parseAmounts(norm).length <= 1
    case 'margen':
    case 'cobro_cxc':
    case 'resumen':
      return true
    case 'proyeccion_caja':
      return !/\b(si|supon\w*|que pasa|stock|producto\w*|cliente\w*)\b/.test(norm)
    default:
      return false
  }
}
