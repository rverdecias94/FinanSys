import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions'
// Solo :free. Primero el router free de OpenRouter; luego modelos concretos.
const TEXT_MODEL = Deno.env.get('OPENROUTER_TEXT_MODEL') || 'openrouter/free'
const TEXT_MODEL_FALLBACKS = (
  Deno.env.get('OPENROUTER_TEXT_FALLBACKS') ||
  [
    'google/gemma-4-31b-it:free',
    'google/gemma-4-26b-a4b-it:free',
    'nvidia/nemotron-3-ultra-550b-a55b:free',
    'nvidia/nemotron-3.5-lightning:free',
    'liquid/lfm-2.5-2.6b:free',
    'thinkingmachines/inkling:free',
    'recursive/flint-v1.0:free',
  ].join(',')
)
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)

const SPANISH_RULE =
  'IDIOMA OBLIGATORIO: responde SIEMPRE en español (de LatAm). Nunca uses inglés en la respuesta al usuario.'

const FINANCE_CATEGORIES = [
  'Ventas', 'Servicios', 'Otros Ingresos',
  'Alquiler', 'Servicios Públicos', 'Transporte', 'Alimentación',
  'Tecnología', 'Marketing', 'Nómina', 'Impuestos',
  'Mantenimiento', 'Suministros', 'Seguros', 'Otros Gastos',
]

type AiAction = 'extract_document' | 'parse_question'

// Fase 2 del chat híbrido: la IA solo interpreta la pregunta en una lista cerrada.
// Debe coincidir con ASSISTANT_INTENTS y validateIntent de src/utils/assistantIntents.js.
const PARSE_INTENTS = [
  'saldo_caja', 'movimientos_mes', 'me_deben', 'debo',
  'stock_bajo', 'actividad_reciente', 'me_alcanza',
  'comparar_meses', 'gastos_por_categoria', 'convertir', 'margen', 'cobro_cxc', 'proyeccion_caja',
  'resumen', 'otra',
]

function parsePeriodParam(v: unknown): { year: number; month: number } | null {
  if (!v || typeof v !== 'object') return null
  const p = v as Record<string, unknown>
  const year = Number(p.year)
  const month = Number(p.month)
  if (!Number.isInteger(year) || year < 2000 || year > 2100) return null
  if (!Number.isInteger(month) || month < 1 || month > 12) return null
  return { year, month }
}
const PARSE_CURRENCIES = ['USD', 'CUP', 'MLC', 'EUR', 'MXN', 'CAD']

function parseCurrencyCode(v: unknown): string | null {
  const c = String(v ?? '').trim().toUpperCase()
  return PARSE_CURRENCIES.includes(c) ? c : null
}

/** Limpia la salida del modelo: intención conocida + parámetros válidos, o 'otra'. */
function sanitizeParsedIntent(raw: unknown): { intent: string; params: Record<string, unknown>; confidence: number } {
  const other = { intent: 'otra', params: {}, confidence: 0 }
  if (!raw || typeof raw !== 'object') return other
  const r = raw as Record<string, unknown>
  const intent = String(r.intent || '')
  const confidence = Number(r.confidence)
  const conf = Number.isFinite(confidence) ? Math.max(0, Math.min(1, confidence)) : 0
  if (!PARSE_INTENTS.includes(intent) || intent === 'otra') return other
  if (conf < 0.6) return other
  const p = (r.params && typeof r.params === 'object' ? r.params : {}) as Record<string, unknown>
  const hasCur = p.currency !== null && p.currency !== undefined && p.currency !== ''
  const cur = hasCur ? parseCurrencyCode(p.currency) : null
  if (hasCur && !cur) return other

  switch (intent) {
    case 'saldo_caja':
      return { intent, params: { currency: cur }, confidence: conf }
    case 'movimientos_mes': {
      const year = Number(p.year)
      const month = Number(p.month)
      const kind = String(p.kind || '')
      if (!Number.isInteger(year) || year < 2000 || year > 2100) return other
      if (!Number.isInteger(month) || month < 1 || month > 12) return other
      if (!['income', 'expense', 'both'].includes(kind)) return other
      return { intent, params: { year, month, kind, currency: cur }, confidence: conf }
    }
    case 'me_alcanza': {
      const amount = Number(p.amount)
      if (!Number.isFinite(amount) || amount <= 0) return other
      return { intent, params: { amount, currency: cur }, confidence: conf }
    }
    case 'actividad_reciente':
      return { intent, params: { onlyToday: p.onlyToday === true }, confidence: conf }
    case 'comparar_meses': {
      const a = parsePeriodParam(p.a)
      const b = parsePeriodParam(p.b)
      if (!a || !b || (a.year === b.year && a.month === b.month)) return other
      const kind = ['income', 'expense', 'both'].includes(String(p.kind)) ? String(p.kind) : 'both'
      return { intent, params: { a, b, kind, currency: cur }, confidence: conf }
    }
    case 'gastos_por_categoria': {
      const period = parsePeriodParam(p)
      if (!period) return other
      return { intent, params: { ...period, kind: p.kind === 'income' ? 'income' : 'expense' }, confidence: conf }
    }
    case 'convertir': {
      const amount = Number(p.amount)
      const from = parseCurrencyCode(p.from)
      const to = parseCurrencyCode(p.to)
      if (!Number.isFinite(amount) || amount <= 0 || !from || !to || from === to) return other
      return { intent, params: { amount, from, to }, confidence: conf }
    }
    case 'margen': {
      const cost = Number(p.cost)
      const price = Number(p.price)
      const quantity = p.quantity === null || p.quantity === undefined ? 1 : Number(p.quantity)
      if (!(cost > 0) || !(price > 0) || !(quantity > 0)) return other
      return { intent, params: { cost, price, quantity, currency: cur }, confidence: conf }
    }
    case 'cobro_cxc': {
      const percent = Number(p.percent)
      if (!(percent > 0) || percent > 100) return other
      return { intent, params: { percent, currency: cur }, confidence: conf }
    }
    case 'proyeccion_caja': {
      const days = p.days === null || p.days === undefined ? null : Number(p.days)
      if (days !== null && (!Number.isInteger(days) || days < 1 || days > 365)) return other
      return { intent, params: { days, currency: cur }, confidence: conf }
    }
    default:
      return { intent, params: {}, confidence: conf }
  }
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

function extractJson(text: string): unknown {
  const trimmed = (text || '').trim()
  try {
    return JSON.parse(trimmed)
  } catch {
    const start = trimmed.indexOf('{')
    const end = trimmed.lastIndexOf('}')
    if (start >= 0 && end > start) {
      return JSON.parse(trimmed.slice(start, end + 1))
    }
    const aStart = trimmed.indexOf('[')
    const aEnd = trimmed.lastIndexOf(']')
    if (aStart >= 0 && aEnd > aStart) {
      return JSON.parse(trimmed.slice(aStart, aEnd + 1))
    }
    throw new Error('La IA no devolvió JSON válido')
  }
}

function friendlyOpenRouterError(status: number, payload: Record<string, unknown>) {
  const err = (payload?.error || {}) as Record<string, unknown>
  const raw = String(err?.message || payload?.message || '').trim()
  const lower = raw.toLowerCase()

  if (status === 429 || lower.includes('rate limit')) {
    return 'El asistente está saturado ahora. Espera 1–2 minutos y reintenta; no es tu cupo del Copiloto.'
  }
  if (status === 402 || lower.includes('credit') || lower.includes('insufficient')) {
    return 'El servicio de IA no tiene capacidad disponible ahora. Reintenta más tarde o contacta soporte.'
  }
  if (
    status === 502 ||
    status === 503 ||
    lower.includes('provider') ||
    lower.includes('overloaded') ||
    lower.includes('no available')
  ) {
    return 'El asistente no respondió. Reintenta en unos segundos.'
  }
  if (!raw || raw === 'Provider returned error' || lower.includes('openrouter') || lower.includes('modelo free')) {
    return 'El asistente no está disponible en este momento. Reintenta; si se repite, espera un minuto.'
  }
  return raw
}

async function openRouterOnce(
  apiKey: string,
  messages: unknown[],
  model: string,
  models?: string[],
) {
  const res = await fetch(OPENROUTER_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'HTTP-Referer': Deno.env.get('OPENROUTER_SITE_URL') || 'https://gestia.app',
      'X-Title': 'GESTIA Copiloto',
    },
    body: JSON.stringify({
      model,
      ...(models && models.length > 1 ? { models } : {}),
      temperature: 0.1,
      messages,
    }),
  })
  const payload = await res.json().catch(() => ({})) as Record<string, unknown>
  return { res, payload }
}

/** Llama a OpenRouter: primero lista `models`, si falla prueba uno a uno. */
async function callOpenRouter(messages: unknown[], model: string) {
  const apiKey = Deno.env.get('OPENROUTER_API_KEY')
  if (!apiKey) {
    throw new Error('OPENROUTER_API_KEY no configurada en la Edge Function')
  }

  const queue = [model, ...TEXT_MODEL_FALLBACKS.filter((m) => m !== model)]
  const unique = [...new Set(queue)]
  // OpenRouter: el campo `models` admite como máximo 3 entradas.
  const batchModels = unique.slice(0, 3)

  // 1) Intento con router/lista corta (OpenRouter hace fallback interno ≤3)
  let lastErr = 'Todos los modelos free fallaron a la vez.'
  {
    const { res, payload } = await openRouterOnce(apiKey, messages, batchModels[0], batchModels)
    if (res.ok) {
      const choices = payload?.choices as Array<{ message?: { content?: string } }> | undefined
      const content = choices?.[0]?.message?.content
      if (content) {
        return {
          text: String(content),
          modelUsed: String(payload?.model || batchModels[0]),
        }
      }
      lastErr = 'Respuesta vacía del modelo.'
    } else {
      lastErr = friendlyOpenRouterError(res.status, payload)
    }
  }

  // 2) Reintento secuencial uno a uno (incluye los que no entraron en el batch)
  for (const m of unique) {
    try {
      const { res, payload } = await openRouterOnce(apiKey, messages, m)
      if (!res.ok) {
        lastErr = friendlyOpenRouterError(res.status, payload)
        continue
      }
      const choices = payload?.choices as Array<{ message?: { content?: string } }> | undefined
      const content = choices?.[0]?.message?.content
      if (!content) {
        lastErr = 'Respuesta vacía del modelo.'
        continue
      }
      return {
        text: String(content),
        modelUsed: String(payload?.model || m),
      }
    } catch (e) {
      lastErr = e instanceof Error ? e.message : lastErr
    }
  }

  throw new Error(
    `${lastErr} Si se repite, espera 1–2 minutos; no es tu cupo del Copiloto.`,
  )
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    const authHeader = req.headers.get('Authorization')
    if (!authHeader) return jsonResponse({ error: 'No autenticado' }, 401)

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_ANON_KEY') ?? '',
      { global: { headers: { Authorization: authHeader } } },
    )

    const { data: userData, error: userError } = await supabase.auth.getUser()
    if (userError || !userData?.user) return jsonResponse({ error: 'Sesión inválida' }, 401)

    const body = await req.json()
    const action = body?.action as AiAction
    const businessId = body?.businessId || null

    // ask_business (la IA respondía con un resumen de tus datos) se retiró en la fase 4
    // del chat híbrido: el asistente calcula las cifras en el navegador.
    if (body?.action === 'ask_business') {
      return jsonResponse({
        error: 'Esta versión del asistente ya no está disponible. Recarga la app para actualizarla.',
      }, 410)
    }

    if (action !== 'extract_document' && action !== 'parse_question') {
      return jsonResponse({ error: 'Acción no soportada' }, 400)
    }

    if (action === 'extract_document') {
      const text = String(body?.text || '').trim()
      if (!text) {
        return jsonResponse({
          error: 'Falta el texto del comprobante. Usa la foto (OCR) o pega el texto.',
        }, 400)
      }
      if (text.length > 40000) {
        return jsonResponse({ error: 'Texto demasiado largo (máx. ~40.000 caracteres)' }, 400)
      }

      const pages = Math.max(1, Math.min(20, Number(body?.pageCount) || Math.ceil(text.length / 2500) || 1))

      // Comprobar cupo SIN consumir aún: si el modelo falla, no se cobran páginas.
      const { data: usagePreview, error: usageErr } = await supabase.rpc('get_ai_usage', {
        p_business_id: businessId,
      })
      if (usageErr) {
        return jsonResponse({ error: usageErr.message || 'No se pudo leer el cupo' }, 403)
      }
      if (!usagePreview?.ai_tools) {
        return jsonResponse({ error: 'Las herramientas de IA requieren un plan de pago (Negocio o Élite)' }, 403)
      }
      {
        const usedPages = Number(usagePreview?.doc_pages_used || 0)
        const limitPages = Number(usagePreview?.doc_pages_limit || 0)
        if (limitPages > 0 && usedPages + pages > limitPages) {
          return jsonResponse({ error: 'Cupo de páginas de importación agotado este mes' }, 403)
        }
      }

      const system = `Eres un extractor contable para PYMES hispanohablantes (LatAm/Cuba).
${SPANISH_RULE}
Responde SOLO con un JSON válido (sin markdown) con esta forma:
{"rows":[{"date":"YYYY-MM-DD|null","amount":number|null,"currency":"USD|CUP|EUR|MXN|null","type":"income"|"expense"|null,"category":string|null,"description":string,"contact_name":string|null,"product_name":string|null,"unit_price":number|null,"quantity":number|null}]}
Reglas:
- Todos los textos (description, contact_name, product_name) en español.
- category debe ser una de: ${FINANCE_CATEGORIES.join(', ')} o null.
- Si hay varias líneas, crea varias filas.
- No inventes montos si no aparecen; usa null.
- El texto puede venir de OCR con errores; interpreta con sentido común pero no inventes cifras.`

      let ai: { text: string; modelUsed: string }
      try {
        ai = await callOpenRouter(
          [
            { role: 'system', content: system },
            { role: 'user', content: `Extrae las operaciones de este texto de comprobante/factura:\n\n${text}` },
          ],
          TEXT_MODEL,
        )
      } catch (orErr) {
        const msg = orErr instanceof Error ? orErr.message : 'El modelo no respondió'
        return jsonResponse({
          error: msg || 'El modelo no respondió. Espera un minuto y pulsa Reintentar.',
        }, 502)
      }

      // Consumir cupo SOLO si el modelo respondió.
      const { data: quota, error: quotaError } = await supabase.rpc('consume_ai_quota', {
        p_kind: 'doc_pages',
        p_units: pages,
        p_business_id: businessId,
      })
      if (quotaError) {
        console.error('consume_ai_quota falló tras extraer documento:', quotaError.message)
      }

      const parsed = extractJson(ai.text) as { rows?: unknown[] }
      const rows = Array.isArray(parsed?.rows) ? parsed.rows : Array.isArray(parsed) ? parsed : []

      return jsonResponse({ rows, quota: quota || usagePreview, pages, model: ai.modelUsed })
    }

    if (action === 'parse_question') {
      const question = String(body?.question || '').trim()
      if (!question) return jsonResponse({ error: 'Pregunta vacía' }, 400)
      if (question.length > 2000) return jsonResponse({ error: 'Pregunta demasiado larga' }, 400)

      const { data: usagePreview, error: usageErr } = await supabase.rpc('get_ai_usage', {
        p_business_id: businessId,
      })
      if (usageErr) {
        return jsonResponse({ error: usageErr.message || 'No se pudo leer el cupo' }, 403)
      }
      if (!usagePreview?.ai_tools) {
        return jsonResponse({ error: 'Las herramientas de IA requieren un plan de pago (Negocio o Élite)' }, 403)
      }
      const used = Number(usagePreview?.calc_queries_used || 0)
      const limit = Number(usagePreview?.calc_queries_limit || 0)
      if (limit > 0 && used >= limit) {
        return jsonResponse({ error: 'Cupo de consultas del asistente agotado este mes' }, 403)
      }

      // Fecha del cliente (zona horaria del negocio) para "este mes", "el mes pasado"…
      const todayRaw = String(body?.today || '')
      const today = /^\d{4}-\d{2}-\d{2}$/.test(todayRaw) ? todayRaw : new Date().toISOString().slice(0, 10)

      // Intención anterior (ya validada aquí) para seguimientos como "¿y el mes anterior?".
      const lastRaw = body?.last_intent
      const last = lastRaw ? sanitizeParsedIntent({ ...lastRaw, confidence: 1 }) : null
      const lastLine = last && last.intent !== 'otra'
        ? `\nPregunta anterior ya interpretada: ${JSON.stringify({ intent: last.intent, params: last.params })}. Si la nueva es un seguimiento corto ("¿y el mes anterior?", "¿y en CUP?", "¿y los gastos?"), devuelve la misma intención con los parámetros cambiados.`
        : ''

      const system = `Eres el intérprete de preguntas del asistente de GESTIA (finanzas de PYMES).
NO respondas la pregunta, NO calcules nada y NO inventes cifras. Solo clasifícala.
Responde SOLO con JSON válido (sin markdown):
{"intent":"<una de la lista>","params":{...},"confidence":0.0-1.0}

Hoy es ${today}. Monedas válidas: ${PARSE_CURRENCIES.join(', ')} ("dólares" = USD, "euros" = EUR). Si no se dice moneda, usa null.

Intenciones (elige UNA):
- saldo_caja {"currency": código|null}: cuánto dinero hay ahora en caja / saldo actual.
- movimientos_mes {"year": número, "month": 1-12, "kind": "income"|"expense"|"both", "currency": código|null}: total de ingresos (facturación, ventas, lo que entró) y/o gastos (lo que salió) de UN mes. "este mes" = mes de hoy; "el mes pasado" = mes anterior a hoy; si dice un mes sin año y ese mes es posterior al mes de hoy, es del año pasado.
- me_deben {}: cuánto me deben en total los clientes (Por cobrar).
- debo {}: cuánto debo en total a proveedores (Por pagar).
- stock_bajo {}: qué productos tienen poco stock o están agotados.
- actividad_reciente {"onlyToday": true|false}: qué pasó / actividad reciente en Auditoría.
- me_alcanza {"amount": número, "currency": código|null}: si alcanza la caja para pagar UN monto concreto.
- comparar_meses {"a": {"year","month"}, "b": {"year","month"}, "kind": "income"|"expense"|"both", "currency": código|null}: comparar ingresos y/o gastos de DOS meses.
- gastos_por_categoria {"year", "month", "kind": "income"|"expense"}: en qué categorías se gastó (o de dónde vinieron los ingresos) en UN mes; si no dice mes, el mes de hoy.
- convertir {"amount": número, "from": código, "to": código}: convertir un monto de una moneda a otra.
- margen {"cost": número, "price": número, "quantity": número|null, "currency": código|null}: cuánto se gana si se compra a un costo y se vende a un precio.
- cobro_cxc {"percent": 1-100, "currency": código|null}: cuánto entraría si se cobra un porcentaje de lo vencido.
- proyeccion_caja {"days": número|null, "currency": código|null}: cuánto habrá en caja en los próximos días o a fin de mes ("fin de mes" = días que faltan para terminar el mes).
- resumen {}: cómo va el negocio en general (caja, mes, cobros, stock).
- otra {}: cualquier otra cosa.

Usa "otra" (no fuerces) si la pregunta:
- habla de una categoría concreta (comida, alquiler, nómina…), un producto, un cliente o proveedor concreto;
- pide un día, una semana, un año entero o un rango de más de dos meses;
- pide ganancia total del negocio, promedios, rankings, causas o consejos;
- plantea un escenario que no sea me_alcanza, cobro_cxc o margen;
- tiene varias preguntas a la vez, o es un saludo.
confidence: qué tan seguro estás de que la intención y los parámetros son exactos.${lastLine}`

      let ai: { text: string; modelUsed: string }
      try {
        ai = await callOpenRouter(
          [
            { role: 'system', content: system },
            { role: 'user', content: question },
          ],
          TEXT_MODEL,
        )
      } catch (orErr) {
        const msg = orErr instanceof Error ? orErr.message : 'El modelo no respondió'
        return jsonResponse({ error: msg }, 502)
      }

      let parsed: { intent: string; params: Record<string, unknown>; confidence: number }
      try {
        parsed = sanitizeParsedIntent(extractJson(ai.text))
      } catch {
        parsed = { intent: 'otra', params: {}, confidence: 0 }
      }

      // Solo se cobra si la pregunta quedó interpretada; si es 'otra', no gasta cupo.
      let quota: unknown = usagePreview
      if (parsed.intent !== 'otra') {
        const { data: q, error: quotaError } = await supabase.rpc('consume_ai_quota', {
          p_kind: 'calc_queries',
          p_units: 1,
          p_business_id: businessId,
        })
        if (quotaError) {
          console.error('consume_ai_quota falló tras interpretar pregunta:', quotaError.message)
        } else {
          quota = q || usagePreview
        }
      }

      return jsonResponse({ ...parsed, quota, model: ai.modelUsed })
    }

    // Solo se soportan extract_document y parse_question (el guard de arriba lo garantiza).
    return jsonResponse({ error: 'Acción no soportada' }, 400)
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Error interno'
    return jsonResponse({ error: message }, 500)
  }
})
