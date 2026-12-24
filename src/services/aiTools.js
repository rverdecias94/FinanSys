import { supabase } from '@/config/supabase'

export async function getAiUsage(businessId) {
  const { data, error } = await supabase.rpc('get_ai_usage', {
    p_business_id: businessId || null,
  })
  if (error) throw error
  return data
}

/**
 * Extrae filas desde texto de comprobante (OpenRouter free = solo texto; sin visión).
 * pageCount: se usa para cupo (aprox. por longitud si no se pasa).
 */
export async function extractDocumentFromText({ text, pageCount, businessId }) {
  const trimmed = String(text || '').trim()
  if (!trimmed) throw new Error('Escribe o pega el texto del comprobante')

  const pages = Math.max(
    1,
    Math.min(20, Number(pageCount) || Math.ceil(trimmed.length / 2500) || 1)
  )

  const { data, error } = await supabase.functions.invoke('ai-tools', {
    body: {
      action: 'extract_document',
      businessId: businessId || null,
      text: trimmed,
      pageCount: pages,
    },
  })

  if (error) throw new Error(error.message || 'Error al llamar a la herramienta IA')
  if (data?.error) throw new Error(data.error)
  return data
}

/**
 * Interruptor de parse_question. Con VITE_ASSISTANT_PARSE=off el asistente
 * solo responde lo que reconoce sin IA.
 */
const ASSISTANT_PARSE_ENABLED = import.meta.env?.VITE_ASSISTANT_PARSE !== 'off'

function localDateKey(d = new Date()) {
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/**
 * Calcula la respuesta de una intención: carga los datos extra si los necesita
 * (categorías, tasas, Radar) y rellena la plantilla. Si faltan datos de una
 * intención que los necesita, devuelve el aviso sin IA (fallbackAnswer).
 */
export async function resolveIntentAnswer(match, snapshot, ctx = {}) {
  const [{ INTENTS_WITH_EXTRA_DATA }, { answerIntent, fallbackAnswer }] = await Promise.all([
    import('@/utils/assistantIntents'),
    import('@/utils/assistantAnswers'),
  ])
  let extra = null
  const needsExtra = INTENTS_WITH_EXTRA_DATA.includes(match.intent)
  if (needsExtra) {
    try {
      const { loadIntentData } = await import('@/services/assistantData')
      extra = await loadIntentData(match, ctx)
    } catch (err) {
      console.warn('No se pudieron cargar los datos del asistente:', err?.message)
    }
  }
  const answer = answerIntent(match, snapshot, { extra })
  if (answer) return answer
  return needsExtra || ctx.useFallback ? fallbackAnswer(match) : null
}

function withIntent(answer, match, flags) {
  // Una pregunta de aclaración no deja intención para seguimientos.
  if (answer.clarify) return { ...answer, ...flags }
  return { ...answer, ...flags, intent: match.intent, params: match.params }
}

/** Mensaje de error de una llamada a la Edge Function (cuerpo JSON o texto). */
async function readInvokeError(error) {
  let detail = ''
  try {
    const ctx = error?.context
    if (ctx) {
      if (typeof ctx.json === 'function') {
        const body = await ctx.json()
        detail = typeof body?.error === 'string' ? body.error : (body?.error?.message || '')
      } else if (typeof ctx.text === 'function') {
        const raw = await ctx.text()
        try {
          const body = JSON.parse(raw)
          detail = typeof body?.error === 'string' ? body.error : ''
        } catch {
          detail = raw
        }
      }
    }
  } catch {
    // ignore
  }
  return String(detail || error?.message || '').trim()
}

/** Errores que el usuario debe ver tal cual (cupo, plan, sesión). */
const USER_FACING_ERROR_RE = /cupo|plan de pago|requieren un plan|sesi[oó]n inv[aá]lida|no autenticado/i

/**
 * Pide a la IA solo la intención y sus parámetros, y responde con plantillas.
 * Devuelve la respuesta, o { notUnderstood: 'unknown' | 'unavailable' } si la
 * IA no la entiende o no responde. Lanza el error si es de cupo, plan o sesión.
 */
export async function answerWithParsedIntent({ question, businessId, snapshot, lastIntent, ctx = {} }) {
  let data
  try {
    const res = await supabase.functions.invoke('ai-tools', {
      body: {
        action: 'parse_question',
        businessId: businessId || null,
        question,
        today: localDateKey(),
        last_intent: lastIntent?.intent ? { intent: lastIntent.intent, params: lastIntent.params || {} } : null,
      },
    })
    const fromData = typeof res.data?.error === 'string' ? res.data.error : ''
    const msg = fromData || (res.error ? await readInvokeError(res.error) : '')
    if (msg && USER_FACING_ERROR_RE.test(msg)) throw new Error(msg)
    if (res.error || fromData) return { notUnderstood: 'unavailable' }
    data = res.data
  } catch (err) {
    if (USER_FACING_ERROR_RE.test(String(err?.message || ''))) throw err
    return { notUnderstood: 'unavailable' }
  }
  if (!data || data.intent === 'otra') return { notUnderstood: 'unknown' }

  const { validateIntent, intentFitsQuestion } = await import('@/utils/assistantIntents')
  const match = validateIntent(data)
  if (!match || !intentFitsQuestion(match, question)) return { notUnderstood: 'unknown' }

  const answer = await resolveIntentAnswer(match, snapshot, { ...ctx, businessId, useFallback: true })
  if (!answer?.answer) return { notUnderstood: 'unknown' }
  return withIntent(answer, match, { local: false, interpreted: true, quota: data.quota })
}

/**
 * Pregunta al asistente del negocio (chat híbrido, fase 4).
 * 1) Detector local + plantillas (sin IA ni cupo).
 * 2) Si no la reconoce, la IA solo interpreta el texto (parse_question).
 * 3) Si tampoco, responde que no la entiende y ofrece ejemplos.
 * Los datos del negocio nunca salen hacia la IA: las cifras se calculan aquí.
 */
export async function askBusinessQuestion({
  question, businessId, userId, lastIntent = null, baseCurrency = null, isElite = false,
}) {
  const trimmed = String(question || '').trim()
  if (!trimmed) throw new Error('Escribe una pregunta')

  let snapshot = null
  try {
    const { buildClientBusinessSnapshot } = await import('@/services/businessSnapshot')
    const payload = await buildClientBusinessSnapshot({
      userId: userId || null,
      businessId: businessId || null,
    })
    snapshot = payload?.snapshot || null
  } catch (err) {
    console.warn('Snapshot cliente incompleto:', err?.message)
  }
  if (!snapshot) {
    throw new Error('No pude leer los datos de tu negocio ahora. Revisa tu conexión y pulsa Reintentar.')
  }

  const ctx = { userId: userId || null, businessId: businessId || null, baseCurrency, isElite }
  const [{ detectIntent }, { notUnderstoodAnswer }] = await Promise.all([
    import('@/utils/assistantIntents'),
    import('@/utils/assistantAnswers'),
  ])

  const match = detectIntent(trimmed, { lastIntent })
  if (match) {
    const local = await resolveIntentAnswer(match, snapshot, ctx)
    if (local?.answer) return withIntent(local, match, { local: true })
  }

  if (!ASSISTANT_PARSE_ENABLED) return { ...notUnderstoodAnswer('unknown'), local: true }

  const parsed = await answerWithParsedIntent({ question: trimmed, businessId, snapshot, lastIntent, ctx })
  if (parsed?.notUnderstood) return { ...notUnderstoodAnswer(parsed.notUnderstood), local: true }
  return parsed
}

/** Lee un .txt / .csv como texto plano. */
export function readPlainTextFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(new Error('No se pudo leer el archivo'))
    reader.readAsText(file, 'UTF-8')
  })
}

/** OCR local (Tesseract.js) — sin visión de pago. Carga diferida del worker. */
export async function ocrImageToText(fileOrBlob, { onProgress } = {}) {
  if (!fileOrBlob) throw new Error('No hay imagen')
  const { createWorker } = await import('tesseract.js')
  const worker = await createWorker('spa', 1, {
    logger: (m) => {
      if (typeof onProgress === 'function' && m?.status === 'recognizing text') {
        onProgress(Math.round((m.progress || 0) * 100))
      }
    },
  })
  try {
    const { data } = await worker.recognize(fileOrBlob)
    return String(data?.text || '').trim()
  } finally {
    await worker.terminate()
  }
}
